require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');
const { Op } = require('sequelize');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://docapture:docaptureai@69.62.83.244:27017/';

function toId(val) {
  if (!val) return null;
  const s = typeof val === 'string' ? val : val.toString();
  if (s.length >= 36) return s.substring(0, 36);
  const cleaned = s.replace(/-/g, '');
  const padded = cleaned.padEnd(32, '0');
  return `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
}

async function main() {
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const mongoDb = mongoose.connection.client.db('test');

  // Get all users
  const users = await mongoDb.collection('users').find({}).toArray();
  console.log('=== MONGODB USERS ===');
  for (const u of users) {
    console.log(`  ${u._id} -> ${toId(u._id)}  email=${u.email}`);
  }
  const existingUserIds = new Set(users.map(u => toId(u._id)));
  console.log(`Total Users in Mongo: ${users.length}`);

  // Get all JDs
  const jds = await mongoDb.collection('jobdescriptions').find({}).toArray();
  console.log(`\n=== MONGODB JOBDESCRIPTIONS (${jds.length}) ===`);
  for (const j of jds) {
    const jdId = toId(j._id);
    const userId = j.user ? toId(j.user) : 'null';
    const userExists = existingUserIds.has(userId);
    console.log(`  JD ${jdId}  user=${userId}  (userInMongo=${userExists ? 'YES' : 'NO'})  title=${j.title}`);
  }

  // Get SQL users
  await sequelize.authenticate();
  const SqlModels = require('../models/sequelize');
  const sqlUsers = await SqlModels.User.findAll({ attributes: ['id'], raw: true });
  const sqlUserIds = new Set(sqlUsers.map(u => u.id));
  console.log(`\n=== SQL USERS (${sqlUsers.length}) ===`);
  for (const u of sqlUsers) {
    console.log(`  ${u.id}`);
  }

  console.log(`\n=== JD -> SQL USER ANALYSIS ===`);
  let matched = 0;
  let unmatched = 0;
  for (const j of jds) {
    const userId = j.user ? toId(j.user) : null;
    if (userId && sqlUserIds.has(userId)) {
      matched++;
    } else {
      unmatched++;
      console.log(`  MISSING: JD ${toId(j._id)} user=${userId} title=${j.title}`);
    }
  }
  console.log(`\nMatched: ${matched}, Unmatched: ${unmatched}`);

  await mongoose.disconnect();
  await sequelize.close();
}
main().catch(e => { console.error(e); process.exit(1); });
