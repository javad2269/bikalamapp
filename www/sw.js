const CACHE_NAME = 'music-player-v9';
const STATIC_FILES = [
    '/', '/index.php', '/app.css', '/app.js', '/api.js', '/manifest.json',
    '/get_songs.php', '/get_playlists.php', '/get_albums.php', '/get_artist_playlists.php',
    '/get_all_tracks.php', '/get_all_playlists.php', '/get_all_albums.php', '/get_all_artist_playlists.php',
    '/get_details.php', '/get_favorites.php', '/get_featured.php', '/get_user_info.php',
    '/search.php', '/favorite.php',
    'https://cdnjs.cloudflare.com/ajax/libs/sweetalert2/11.14.1/sweetalert2.all.min.js'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async cache => {
            for (const url of STATIC_FILES) {
                try {
                    const response = await fetch(url, { cache: 'reload' });
                    if (response && response.ok) await cache.put(url, response);
                } catch (err) { console.warn(`Network error for ${url}:`, err); }
            }
            return self.skipWaiting();
        })
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => Promise.all(
            cacheNames.map(name => name !== CACHE_NAME ? caches.delete(name) : null)
        )).then(() => self.clients.claim())
    );
});

function isAudioRequest(url) { return /\.(mp3|wav|ogg|m4a|aac|flac)(\?.*)?$/i.test(url); }
function isApiRequest(url) { return url.includes('/get_') || url.includes('/favorite.php') || url.includes('/search.php') || url.includes('proxy_stream.php'); }

self.addEventListener('fetch', event => {
    const requestUrl = event.request.url;
    if (!requestUrl.startsWith('http')) return;
    const urlObj = new URL(requestUrl);

    // 🟢 جلوگیری از دخالت در درخواست‌های Cross-Origin
    if (urlObj.origin !== self.location.origin) return; 

    if (isAudioRequest(requestUrl) || isApiRequest(requestUrl)) {
        event.respondWith(fetch(event.request));
        return;
    }

    event.respondWith(
        fetch(event.request).then(response => {
            if (response && response.status === 200 && event.request.method === 'GET') {
                const responseClone = response.clone();
                caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseClone));
            }
            return response;
        }).catch(() => {
            return caches.match(event.request).then(cachedResponse => {
                if (cachedResponse) return cachedResponse;
                if (event.request.mode === 'navigate') return caches.match('/index.php');
                return new Response('آفلاین', { status: 503 });
            });
        })
    );
});