export default ({ env }: { env: any }) => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  app: { keys: env.array('APP_KEYS', ['reservas-key-1', 'reservas-key-2']) },
  url: env('STRAPI_URL', 'http://localhost:1337'),
});
