export const sendJson = (res, body, maxAge = 60) => {
  res.set('Cache-Control', `public, max-age=${maxAge}`);
  res.type('application/json').send(body);
};