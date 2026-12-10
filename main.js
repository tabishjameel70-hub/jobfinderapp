const dotenv = require('dotenv');
dotenv.config();
const express = require('express');
const app = express();
const path = require('path');
const ejs = require('ejs');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

const connectToDB = require('./config/db');
const userModel = require('./models/user');
const postjobsModel = require('./models/postjobs');
const messageModel = require('./models/message');
const ApplyModel = require('./models/apply');
const companyModel = require('./models/company');

const upload = require('./middleware/upload');
const uploadToCloudinary = require('./utils/uploadtocloudinary');

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(cookieParser());

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Database connection middleware
app.use(async (req, res, next) => {
    try {
        await connectToDB();
        next();
    } catch (error) {
        console.error('Database connection failed:', error);
        return res.status(503).json({
            success: false,
            message: 'Database connection unavailable'
        });
    }
});

const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
};

// ==================== PUBLIC & AUTH ROUTES ====================

app.get('/signup', (req, res) => {
    res.render('signup');
});

app.post('/signup', async (req, res) => {
    try {
        const { username, email, password } = req.body;
        if (!username || !email || !password) {
            return res.status(400).send('All fields are required.');
        }

        const existingUser = await userModel.findOne({ email });
        if (existingUser) {
            return res.redirect('/login');
        }

        const salt = await bcrypt.genSalt(10);
        const hash = await bcrypt.hash(password, salt);

        await userModel.create({
            username,
            email,
            password: hash,
            passion: ''
        });

        const token = jwt.sign({ email }, process.env.JWT);
        res.cookie('token', token, cookieOptions);
        res.redirect('/role');
    } catch (error) {
        console.error('Signup error:', error);
        res.status(500).send('Failed to create account.');
    }
});

app.get('/login', (req, res) => {
    res.render('login');
});

app.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await userModel.findOne({ email });

        if (!user) {
            return res.redirect('/login');
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.redirect('/login');
        }

        const token = jwt.sign({ email: user.email }, process.env.JWT);
        res.cookie('token', token, cookieOptions);

        if (user.role === 'recruiter') {
            return res.redirect('/recruiter-home');
        }

        if (user.role === 'user') {
            return res.redirect(user.passion ? '/' : '/choose-passion');
        }

        return res.redirect('/role');
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).send('Login failed.');
    }
});

app.get('/logout', (req, res) => {
    res.clearCookie('token');
    res.redirect('/login');
});

app.get('/role', isLoggined, (req, res) => {
    res.render('role');
});

app.post('/create', isLoggined, async (req, res) => {
    try {
        const { role } = req.body;
        await userModel.findOneAndUpdate(
            { email: req.user.email },
            { role },
            { new: true }
        );

        if (role === 'user') {
            res.redirect('/choose-passion');
        } else {
            res.redirect('/company-setup');
        }
    } catch (error) {
        console.error('Role update error:', error);
        res.status(500).send('Failed to update role.');
    }
});

app.get('/choose-passion', isLoggined, onlyUser, (req, res) => {
    res.render('passion');
});

app.post('/passions', isLoggined, onlyUser, async (req, res) => {
    try {
        const { passion } = req.body;
        await userModel.findOneAndUpdate(
            { email: req.user.email },
            { passion },
            { new: true }
        );
        res.redirect('/');
    } catch (error) {
        console.error('Passion update error:', error);
        res.status(500).send('Failed to save passion.');
    }
});

// ==================== JOB SEEKER (USER) ROUTES ====================

app.get('/', isLoggined, onlyUser, async (req, res) => {
    try {
        const user = await userModel.findById(req.user._id);
        const jobs = await postjobsModel
            .find()
            .populate('recruiter')
            .populate('company')
            .sort({ createdAt: -1 });

        const applications = await ApplyModel.find({
            applicant: req.user._id
        })
            .populate('job')
            .populate('applicant');

        res.render('home', { user, jobs, applications });
    } catch (error) {
        console.error('Home load error:', error);
        res.status(500).send('Something went wrong loading the homepage.');
    }
});

app.post('/', isLoggined, onlyUser, upload.single('image'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).send('Please select an image to upload.');
        }

        const user = await userModel.findById(req.user._id);
        const image = await uploadToCloudinary(req.file.buffer, 'uploads');
        user.profileImage = image.secure_url || image;
        await user.save();

        res.redirect('/user/profile');
    } catch (error) {
        console.error('Profile image upload error:', error);
        res.status(500).send('Failed to upload profile image.');
    }
});

app.get('/user/profile', isLoggined, onlyUser, async (req, res) => {
    try {
        const user = await userModel.findById(req.user._id);
        res.render('candidate-profile', { user });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load profile.');
    }
});

app.get('/jobs', isLoggined, async (req, res) => {
    try {
        const jobs = await postjobsModel
            .find()
            .populate('company')
            .sort({ createdAt: -1 });
        res.render('jobs', { jobs });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load jobs.');
    }
});

app.get('/jobs/:id', isLoggined, async (req, res) => {
    try {
        const jobs = await postjobsModel
            .findById(req.params.id)
            .populate('company');
        if (!jobs) {
            return res.status(404).send('Job not found.');
        }
        res.render('job-details', { jobs });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load job details.');
    }
});

app.get('/jobDetails', async (req, res) => {
    try {
        const jobs = await postjobsModel
            .find()
            .populate('recruiter')
            .populate('company')
            .sort({ createdAt: -1 });
        res.render('jobDetails', { jobs });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load the feed.');
    }
});

app.get('/saved-jobs', isLoggined, onlyUser, async (req, res) => {
    try {
        const user = await userModel
            .findById(req.user._id)
            .populate({
                path: 'saveJobs',
                populate: { path: 'company' }
            });
        res.render('saved-jobs', { user });
    } catch (error) {
        console.error(error);
        res.status(500).send('Something went wrong.');
    }
});

app.post('/save-jobs/:id', isLoggined, onlyUser, async (req, res) => {
    try {
        const job = await postjobsModel.findById(req.params.id);
        if (!job) {
            return res.status(404).send('Job not found.');
        }
        const user = await userModel.findById(req.user._id);
        if (!user.saveJobs.some(id => id.toString() === job._id.toString())) {
            user.saveJobs.push(job._id);
            await user.save();
        }
        res.redirect('/jobs');
    } catch (error) {
        console.error(error);
        res.status(500).send('Something went wrong.');
    }
});

app.post('/remove-saved-job/:id', isLoggined, onlyUser, async (req, res) => {
    try {
        const user = await userModel.findById(req.user._id);
        user.saveJobs = user.saveJobs.filter(
            jobId => jobId.toString() !== req.params.id
        );
        await user.save();
        res.redirect('/saved-jobs');
    } catch (error) {
        console.error(error);
        res.status(500).send('Something went wrong.');
    }
});

app.get('/apply/:id', isLoggined, onlyUser, async (req, res) => {
    try {
        const jobs = await postjobsModel
            .findById(req.params.id)
            .populate('recruiter')
            .populate('company');
        if (!jobs) {
            return res.status(404).send('Job not found.');
        }
        const user = await userModel.findById(req.user._id);
        res.render('apply', { jobs, user });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load application page.');
    }
});

app.post('/apply/:id', isLoggined, onlyUser, upload.single('resume'), async (req, res) => {
    try {
        const { name, email, phone, coverLetter } = req.body;
        const resume = req.file;

        if (!resume) {
            return res.status(400).send('Please upload your resume.');
        }

        const existingApplication = await ApplyModel.findOne({
            applicant: req.user._id,
            job: req.params.id
        });

        if (existingApplication) {
            return res.status(400).send('You have already applied for this job.');
        }

        const result = await uploadToCloudinary(resume.buffer, 'uploads');

        await ApplyModel.create({
            applicant: req.user._id,
            job: req.params.id,
            name,
            email,
            phone,
            resume: result.secure_url || result,
            coverLetter,
            status: 'Pending'
        });

        res.redirect('/application-success');
    } catch (error) {
        console.error('Application submit error:', error);
        res.status(500).send('Failed to submit application.');
    }
});

app.get('/application-success', isLoggined, onlyUser, async (req, res) => {
    try {
        const application = await ApplyModel.findOne({ applicant: req.user._id })
            .populate('job')
            .sort({ createdAt: -1 });
        res.render('application-success', { application });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load confirmation page.');
    }
});

app.get('/messages', isLoggined, async (req, res) => {
    try {
        const messages = await messageModel
            .find({ receiver: req.user._id })
            .populate('sender')
            .sort({ createdAt: -1 });
        res.render('message', { messages });
    } catch (error) {
        res.status(500).send('Server Error: ' + error.message);
    }
});

// ==================== RECRUITER ROUTES ====================

app.get('/company-setup', isLoggined, onlyRecruiter, (req, res) => {
    res.render('company-setup');
});

app.post('/company-setup', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const { companyName, industry, companySize, location, website, recruiterName, position, description } = req.body;

        await companyModel.create({
            companyName,
            industry,
            companySize,
            location,
            website,
            recruiterName,
            position,
            description,
            recruiter: req.user._id
        });

        res.redirect('/recruiter-home');
    } catch (error) {
        console.error('Error creating company:', error);
        res.status(500).send('Error setting up company profile.');
    }
});

app.get('/recruiter-home', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const jobs = await postjobsModel
            .find({ recruiter: req.user._id })
            .populate('recruiter')
            .populate('company')
            .sort({ createdAt: -1 });

        const recruiter = await companyModel.findOne({
            recruiter: req.user._id
        });

        const jobIds = jobs.map(job => job._id);

        const applications = await ApplyModel.find({
            job: { $in: jobIds }
        })
            .populate('job')
            .populate('applicant');

        const candidates = await userModel.find({ role: 'user' });

        res.render('recruiter', {
            jobs,
            recruiter,
            applications,
            candidates
        });
    } catch (error) {
        console.error('Recruiter home error:', error);
        res.status(500).send('Failed to load recruiter dashboard.');
    }
});

app.get('/profile', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const recruiter = await companyModel.findOne({ recruiter: req.user._id });
        res.render('recruiter-profile', { recruiter });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load recruiter profile.');
    }
});

app.get('/post-job', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const recruiter = await companyModel.findOne({ recruiter: req.user._id });
        res.render('postjobs', { recruiter });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load post job page.');
    }
});

app.post('/post-job', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const {
            title,
            jobType,
            location,
            category,
            workplace,
            salary,
            salaryMax,
            description,
            requirements
        } = req.body;

        const company = await companyModel.findOne({
            recruiter: req.user._id
        });

        if (!company) {
            return res.status(404).send('Company profile not found.');
        }

        await postjobsModel.create({
            firmName: company.companyName,
            title,
            jobType,
            location,
            category,
            workplace,
            salary: Number(salary),
            salaryMax: Number(salaryMax),
            description,
            requirements,
            recruiter: req.user._id,
            company: company._id
        });

        res.redirect('/recruiter-home');
    } catch (error) {
        console.error('Error posting job:', error);
        res.status(500).send('Error posting job.');
    }
});

app.get('/myjobs', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const jobs = await postjobsModel
            .find({ recruiter: req.user._id })
            .populate('recruiter')
            .populate('company')
            .sort({ createdAt: -1 });
        res.render('my-jobs', { jobs });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load jobs.');
    }
});

app.get('/see-details/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const jobs = await postjobsModel
            .findById(req.params.id)
            .populate('recruiter')
            .populate('company');
        if (!jobs) {
            return res.status(404).send('Job not found.');
        }
        res.render('see-details', { jobs });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load job details.');
    }
});

app.get('/candidates', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const candidates = await userModel.find({ role: 'user' });
        res.render('candidates', { candidates });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load candidates.');
    }
});

app.get('/candidates/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const candidate = await userModel.findById(req.params.id);
        if (!candidate) {
            return res.status(404).send('Candidate not found.');
        }
        res.render('candidateProfile', { candidate });
    } catch (error) {
        res.status(500).send('Server Error.');
    }
});

app.get('/applications', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const jobs = await postjobsModel.find({ recruiter: req.user._id });
        const jobIds = jobs.map(job => job._id);
        const applications = await ApplyModel.find({
            job: { $in: jobIds }
        })
            .populate('job')
            .populate('applicant');
        res.render('application', { applications });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load applications.');
    }
});

app.get('/resume/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const application = await ApplyModel
            .findById(req.params.id)
            .populate('job')
            .populate('applicant');

        if (!application || !application.job || application.job.recruiter.toString() !== req.user._id.toString()) {
            return res.status(403).send('Unauthorized access to resume.');
        }

        res.render('resume', { application });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load resume.');
    }
});

app.get('/applications/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const application = await ApplyModel
            .findById(req.params.id)
            .populate('job')
            .populate('applicant');

        if (!application || !application.job || application.job.recruiter.toString() !== req.user._id.toString()) {
            return res.status(403).send('Unauthorized access to application.');
        }

        res.render('view-candidate', { application });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load candidate application.');
    }
});

app.post('/applications/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const application = await ApplyModel.findById(req.params.id).populate('job');

        if (!application) {
            return res.status(404).send('Application not found.');
        }

        if (!application.job || application.job.recruiter.toString() !== req.user._id.toString()) {
            return res.status(403).send('Unauthorized to update this application.');
        }

        application.status = req.body.status;
        await application.save();

        return res.redirect('/applications/' + req.params.id);
    } catch (error) {
        return res.status(500).send('Server Error: ' + error.message);
    }
});

app.get('/contact-candidate/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const candidate = await userModel.findById(req.params.id);
        if (!candidate) {
            return res.status(404).send('Candidate not found.');
        }
        res.render('contact-candidate', { candidate });
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to load contact form.');
    }
});

app.post('/contact-candidate/:id', isLoggined, onlyRecruiter, async (req, res) => {
    try {
        const { subject, message } = req.body;
        await messageModel.create({
            subject,
            message,
            sender: req.user._id,
            receiver: req.params.id,
            read: false
        });
        res.redirect('/recruiter-home');
    } catch (error) {
        console.error(error);
        res.status(500).send('Failed to send message.');
    }
});

// ==================== MIDDLEWARES ====================

function onlyUser(req, res, next) {
    if (req.user.role !== 'user') {
        return res.redirect('/recruiter-home');
    }
    next();
}

function onlyRecruiter(req, res, next) {
    if (req.user.role !== 'recruiter') {
        return res.redirect('/');
    }
    next();
}

async function isLoggined(req, res, next) {
    if (!req.cookies || !req.cookies.token) {
        return res.redirect('/login');
    }
    try {
        const decoded = jwt.verify(req.cookies.token, process.env.JWT);
        const user = await userModel.findOne({ email: decoded.email });
        if (!user) {
            return res.redirect('/login');
        }
        req.user = user;
        next();
    } catch (err) {
        res.redirect('/login');
    }
}

if (!process.env.VERCEL) {
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
        console.log(`Server running locally on http://localhost:${PORT}`);
    });
}

module.exports = app;