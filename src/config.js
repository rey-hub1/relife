import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || process.env.RELIFE_PORT || process.env.LIFEOS_PORT || '8000', 10),
  db: {
    host: process.env.RELIFE_DB_HOST || process.env.LIFEOS_DB_HOST || process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.RELIFE_DB_PORT || process.env.LIFEOS_DB_PORT || process.env.DB_PORT || '5432', 10),
    database: process.env.RELIFE_DB_NAME || process.env.LIFEOS_DB_NAME || process.env.DB_NAME || 'lifeos',
    user: process.env.RELIFE_DB_USER || process.env.LIFEOS_DB_USER || process.env.DB_USER || 'reynonawfal',
    password: process.env.RELIFE_DB_PASSWORD || process.env.LIFEOS_DB_PASSWORD || process.env.DB_PASSWORD || '',
  },
  sessionSecret: process.env.RELIFE_SECRET_KEY || process.env.LIFEOS_SECRET_KEY || 'edi-lifeos-secret-session-key-32chars',
  timezone: process.env.RELIFE_TIMEZONE || process.env.LIFEOS_TIMEZONE || 'Asia/Jakarta',
  weather: {
    latitude: parseFloat(process.env.RELIFE_WEATHER_LATITUDE || process.env.LIFEOS_WEATHER_LATITUDE || '-6.2088'),
    longitude: parseFloat(process.env.RELIFE_WEATHER_LONGITUDE || process.env.LIFEOS_WEATHER_LONGITUDE || '106.8456'),
    location: process.env.RELIFE_WEATHER_LOCATION || process.env.LIFEOS_WEATHER_LOCATION || 'Jakarta',
  },
  trustProxy: process.env.RELIFE_TRUST_PROXY === 'true' || process.env.LIFEOS_TRUST_PROXY === 'true',
  apiToken: process.env.RELIFE_API_TOKEN || process.env.LIFEOS_API_TOKEN || '',
};
