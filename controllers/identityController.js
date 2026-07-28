// backendskillmatrix/controllers/identityController.js
const crypto = require('crypto');
const { CandidateIdentity } = require('../models/sequelize');

exports.list = async (req, res) => {
  const rows = await CandidateIdentity.findAll({ where: { userId: req.user.id } });
  res.json(rows);
};

exports.merge = async (req, res) => {
  const { canonicalIdA, canonicalIdB } = req.body;
  // repoint all B leaves onto A, pin them so auto-resolve won't undo it
  await CandidateIdentity.update(
    { canonicalId: canonicalIdA, mergeType: 'manual', pinned: true },
    { where: { userId: req.user.id, canonicalId: canonicalIdB } },
  );
  res.json({ success: true });
};

exports.split = async (req, res) => {
  const { normalizedEmail } = req.body;
  const newId = crypto.randomUUID();
  await CandidateIdentity.update(
    { canonicalId: newId, mergeType: 'manual', pinned: true },
    { where: { userId: req.user.id, normalizedEmail } },
  );
  res.json({ success: true, canonicalId: newId });
};
