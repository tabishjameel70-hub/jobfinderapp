const multer = require('multer');
const allowedResumeTypes = [
    'application/pdf',
    'application/msword', // .doc
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document' // .docx
];
const uploads = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit (adjust back to 50 if needed)
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/') || allowedResumeTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Only images and resumes (PDF, DOC, DOCX) are allowed'), false);
        }
    }
});

module.exports = uploads;
