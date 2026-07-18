require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');

async function test() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const mongoDb = mongoose.connection.client.db('test');
  
  // Check resume doc field names
  const r = await mongoDb.collection('resumes').findOne({});
  console.log('Mongo Resume fields:', Object.keys(r));
  console.log('Sample values:');
  console.log('  _id:', r._id.toString());
  console.log('  user:', r.user ? r.user.toString() : 'null');
  console.log('  title:', r.title);
  console.log('  fileName:', r.fileName);
  console.log('  filename:', r.filename);
  console.log('  originalName:', r.originalName);
  console.log('  s3Key:', r.s3Key);
  console.log('  fileType:', r.fileType);
  console.log('  fileSize:', r.fileSize);
  console.log('  extractedText:', r.extractedText ? r.extractedText.substring(0, 100) : 'null');
  
  await mongoose.disconnect();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
