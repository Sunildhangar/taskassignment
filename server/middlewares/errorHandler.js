const logger = require('../utils/logger');

const errorHandler = (err, req, res, next) => {
  let error = { ...err };
  error.message = err.message;

  const requestContext = {
    method: req?.method,
    path: req?.originalUrl || req?.path,
    userId: req?.user?.id || req?.user?._id || null
  };

  // Centralized structured error logging for easier production debugging.
  logger.error(error.message || 'Unhandled server error', {
    stack: err?.stack,
    request: requestContext
  });

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    const message = 'Resource not found';
    error = { message, statusCode: 404 };
    logger.warn('CastError handled', { request: requestContext, statusCode: 404 });
  }

  // Mongoose duplicate key
  if (err.code === 11000) {
    const message = 'Duplicate field value entered';
    error = { message, statusCode: 400 };
    logger.warn('Duplicate key error handled', { request: requestContext, statusCode: 400 });
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const message = Object.values(err.errors).map(val => val.message).join(', ');
    error = { message, statusCode: 400 };
    logger.info('Validation error handled', { request: requestContext, statusCode: 400 });
  }

  res.status(error.statusCode || 500).json({
    success: false,
    message: error.message || 'Server Error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
};

module.exports = { errorHandler };

