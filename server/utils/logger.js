const SENSITIVE_KEYS = ['password', 'token', 'accessToken', 'refreshToken', 'authorization', 'secret'];

const isProduction = process.env.NODE_ENV === 'production';

const isSensitiveKey = (key = '') => {
  return SENSITIVE_KEYS.includes(String(key).toLowerCase());
};

const sanitizeValue = (value, depth = 0) => {
  if (value === null || value === undefined) {
    return value;
  }

  if (depth > 4) {
    return '[Truncated]';
  }

  if (Array.isArray(value)) {
    return value.map(item => sanitizeValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const sanitizedObject = {};

    Object.keys(value).forEach(key => {
      if (isSensitiveKey(key)) {
        sanitizedObject[key] = '[REDACTED]';
      } else {
        sanitizedObject[key] = sanitizeValue(value[key], depth + 1);
      }
    });

    return sanitizedObject;
  }

  return value;
};

const buildPayload = (level, message, metadata = {}) => {
  return {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...sanitizeValue(metadata)
  };
};

const log = (level, message, metadata = {}) => {
  const payload = buildPayload(level, message, metadata);

  if (isProduction) {
    console.log(JSON.stringify(payload));
    return;
  }

  const loggerMethod = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
  loggerMethod(payload);
};

const logger = {
  error: (message, metadata) => log('error', message, metadata),
  warn: (message, metadata) => log('warn', message, metadata),
  info: (message, metadata) => log('info', message, metadata)
};

module.exports = logger;
