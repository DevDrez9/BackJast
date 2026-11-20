const fs = require('fs');
const crypto = require('crypto');
// Read as buffer and convert to string to handle mixed encodings
const buf = fs.readFileSync('.env');
let content = buf.toString('utf8');
// If there's still null bytes from utf16le append, remove them
content = content.replace(/\x00/g, '');
const lines = content.split('\n').filter(line => line.trim() && !line.includes('ENCRYPTION_SECRET'));
const newSecret = crypto.randomBytes(32).toString('hex');
lines.push('ENCRYPTION_SECRET=' + newSecret);
fs.writeFileSync('.env', lines.join('\n') + '\n', 'utf8');
console.log('Fixed .env');
require('dotenv').config();
console.log('ENCRYPTION_SECRET loaded:', !!process.env.ENCRYPTION_SECRET);
