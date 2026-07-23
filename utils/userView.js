/**
 * Serialize a User row for API responses.
 *
 * The subscription used to be a nested subdocument in Mongo and became flat
 * columns (subscriptionPlan, subscriptionExpiresAt, ...) in the SQL migration.
 * The frontend was never updated, so AdminDashboard, AdminUserDetail and
 * UserProfile all still read `user.subscription.plan` - which threw
 * "Cannot read properties of undefined" and tripped the error boundary into
 * "Something went wrong".
 *
 * The nested shape is re-added here rather than rewritten in three components,
 * so every existing consumer keeps working. Flat fields are preserved too, so
 * nothing that reads them breaks.
 */
function toUserView(user) {
  if (!user) return user;
  const plain = typeof user.get === 'function' ? user.get({ plain: true }) : { ...user };

  // Mongo exposed the primary key as `_id`; the SQL migration made it `id`, but
  // the frontend (AdminDashboard approve/reject/manage, AdminUserDetail, ...)
  // still reads `user._id`. Without this alias those actions send
  // `/admin/approve-user/undefined` -> "User not found". Alias id -> _id here so
  // every user API response keeps working, matching the subscription shim below.
  if (plain._id === undefined && plain.id !== undefined) plain._id = plain.id;

  plain.subscription = {
    plan: plain.subscriptionPlan ?? 'trial',
    startedAt: plain.subscriptionStartedAt ?? null,
    expiresAt: plain.subscriptionExpiresAt ?? null,
    isActive: plain.subscriptionIsActive ?? false,
    limits: {
      jdUploads: plain.subscriptionLimitsJdUploads ?? 0,
      resumeUploads: plain.subscriptionLimitsResumeUploads ?? 0,
      assessments: plain.subscriptionLimitsAssessments ?? 0,
    },
  };

  plain.usage = {
    jdUploads: plain.usageJdUploads ?? 0,
    resumeUploads: plain.usageResumeUploads ?? 0,
    assessments: plain.usageAssessments ?? 0,
  };

  return plain;
}

function toUserViews(users = []) {
  return users.map(toUserView);
}

module.exports = { toUserView, toUserViews };
