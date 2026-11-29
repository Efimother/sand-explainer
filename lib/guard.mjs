// Защита локального сервера от чужих страниц. Сервер слушает только 127.0.0.1, но браузер пользователя
// может отправить на localhost запрос с любого открытого сайта (CSRF) или через подмену DNS (DNS rebinding).
// Без защиты такая страница могла бы тратить подписку Claude и ключ ElevenLabs и писать в библиотеку сценок.

/**
 * Что не так с запросом, или null, если всё в порядке.
 * Для всех запросов — адрес сервера (Host) должен быть нашим: так не пройдёт подмена DNS.
 * Для изменяющих запросов (POST) — ещё и страница-источник (Origin, Sec-Fetch-Site) и тип содержимого:
 * обычная HTML-форма с чужого сайта не умеет отправить application/json без проверки CORS.
 */
export function requestProblem(req, port, { post = false } = {}) {
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  const host = String(req.headers.host || '').toLowerCase();
  if (!hosts.includes(host)) return 'чужой адрес сервера';
  if (!post) return null;
  const origin = req.headers.origin;
  if (origin !== undefined && !hosts.some(h => String(origin).toLowerCase() === `http://${h}`)) return 'запрос с чужой страницы';
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return 'запрос с чужой страницы';
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return 'нужен application/json';
  return null;
}
