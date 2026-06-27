// One-off: set a user's password directly (bcrypt, 10 rounds).
// Usage: node setPassword.js <email> <newPassword>
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const email = process.argv[2];
const newPassword = process.argv[3];
if (!email || !newPassword) {
  console.error('Usage: node setPassword.js <email> <newPassword>');
  process.exit(1);
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const Users = mongoose.connection.collection('users');

  const user = await Users.findOne({ email });
  if (!user) {
    console.error(`No user found with email: ${email}`);
    process.exit(1);
  }

  const hashed = await bcrypt.hash(newPassword, 10);
  await Users.updateOne(
    { email },
    { $set: { password: hashed, isEmailVerified: true, isApproved: true } }
  );

  // verify the hash round-trips
  const after = await Users.findOne({ email });
  const ok = await bcrypt.compare(newPassword, after.password);
  console.log('Password set for:', email, '| verify compare:', ok, '| approved:', after.isApproved);

  await mongoose.disconnect();
  console.log('Done. Log in with the new password.');
})().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
