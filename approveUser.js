// One-off: verify + approve a user so they can log in locally.
// Usage: node approveUser.js you@example.com
require('dotenv').config();
const mongoose = require('mongoose');

const email = process.argv[2];
if (!email) {
  console.error('Usage: node approveUser.js <email>');
  process.exit(1);
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const User = mongoose.connection.collection('users');

  const before = await User.findOne({ email });
  if (!before) {
    console.error(`No user found with email: ${email}`);
    process.exit(1);
  }

  await User.updateOne(
    { email },
    {
      $set: {
        isEmailVerified: true,
        isApproved: true,
        'subscription.plan': 'paid',
        'subscription.isActive': true,
        'subscription.expiresAt': new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
    }
  );

  const after = await User.findOne({ email });
  console.log('Updated user:', {
    email: after.email,
    isEmailVerified: after.isEmailVerified,
    isApproved: after.isApproved,
    isAdmin: after.isAdmin,
    plan: after.subscription?.plan,
  });

  await mongoose.disconnect();
  console.log('Done. Try logging in now.');
})().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
