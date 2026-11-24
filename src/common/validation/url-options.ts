export const UPLOAD_URL_OPTIONS = {
  protocols: ['http', 'https'],
  require_protocol: true,
  get require_tld() {
    return process.env.NODE_ENV === 'production';
  },
};
