function verifyOwnership(model) {
  return async (req, res, next) => {
    try {
      const id = req.params.resumeId || req.params.jobDescriptionId || req.params.sessionId || req.params.id;

      const doc = await (model.findByPk ? model.findByPk(id) : model.findById(id));

      if (!doc) {
        console.log('Document not found in DB for ID:', id);
        return res.status(404).json({ error: 'Document not found' });
      }

      if (req.user.isAdmin) {
        return next();
      }

      const ownerId = doc.userId || (doc.user ? doc.user.toString() : null);
      if (ownerId !== req.user.id) {
        return res.status(403).json({
          error: 'Access denied',
          details: {
            documentOwner: doc.userId || doc.user,
            requestingUser: req.user.id
          }
        });
      }

      next();
    } catch (error) {
      console.error('Ownership verification error:', error);
      res.status(500).json({
        error: 'Server error',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  };
}

module.exports = { verifyOwnership };
