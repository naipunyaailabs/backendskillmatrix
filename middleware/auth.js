const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

const authenticateJWT = (req, res, next) => {
  const token = req.cookies.token;
  if (!token) return res.status(401).json({ message: 'Access denied. No token provided.' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'Invalid token.' });
    req.user = user;
    next();
  });
};

const isAdmin = (req, res, next) => {
  if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required.' });
  next();
};

function authenticateJobPoster(req, res, next) {
  const token = req.cookies?.jobToken || req.headers.authorization?.split(' ')[1];
  const adminToken = req.cookies?.token || req.headers.authorization?.split(' ')[1];

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
      return next();
    } catch (err) {
      // Continue to admin check
    }
  }

  if (adminToken) {
    try {
      const decoded = jwt.verify(adminToken, JWT_SECRET);
      if (decoded.isAdmin) {
        req.user = { isAdmin: true };
        return next();
      }
    } catch (err) {
      return res.status(403).json({ message: 'Invalid token' });
    }
  }

  return res.status(401).json({ message: 'Login required' });
}

module.exports = { authenticateJWT, isAdmin, authenticateJobPoster };
