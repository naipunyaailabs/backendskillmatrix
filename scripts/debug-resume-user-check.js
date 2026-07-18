require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');

async function test() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  await sequelize.authenticate();

  const mongoDb = mongoose.connection.client.db('test');

  // Get all users in Users table
  const [users] = await sequelize.query('SELECT id FROM Users');
  const userIds = new Set(users.map(u => u.id));
  console.log('Users in SQL:', users.length);
  users.slice(0, 5).forEach(u => console.log('  ', u.id));

  // Get all resumes from mongo and check their userId
  const resumes = await mongoDb.collection('resumes').find({}).toArray();
  console.log('\nResumes in MongoDB:', resumes.length);

  let missingUsers = 0;
  const missingUserIds = new Set();
  for (const r of resumes) {
    if (r.user) {
      const cleaned = r.user.toString().replace(/-/g, '').padEnd(32, '0');
      const formattedId = cleaned.slice(0,8)+'-'+cleaned.slice(8,12)+'-'+cleaned.slice(12,16)+'-'+cleaned.slice(16,20)+'-'+cleaned.slice(20,32);
      if (!userIds.has(formattedId)) {
        missingUsers++;
        missingUserIds.add(formattedId);
      }
    }
  }
  console.log('Resumes with missing userId:', missingUsers);
  if (missingUserIds.size > 0) {
    console.log('Sample missing userIds:');
    [...missingUserIds].slice(0, 5).forEach(id => console.log('  ', id));
  }

  // Find one resume that has a missing user
  if (missingUserIds.size > 0) {
    const sampleMissing = [...missingUserIds][0];
    // Find the original mongo doc
    for (const r of resumes) {
      if (r.user) {
        const cleaned = r.user.toString().replace(/-/g, '').padEnd(32, '0');
        const formattedId = cleaned.slice(0,8)+'-'+cleaned.slice(8,12)+'-'+cleaned.slice(12,16)+'-'+cleaned.slice(16,20)+'-'+cleaned.slice(20,32);
        if (formattedId === sampleMissing) {
          console.log('\nSample resume:', r._id.toString(), 'references user:', r.user.toString());
          break;
        }
      }
    }
  }

  await mongoose.disconnect();
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
