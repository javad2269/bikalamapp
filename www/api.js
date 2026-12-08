cat > www/api.js << 'ENDOFFILE'
// api.js - نسخه Capacitor با آدرس سرور ثابت
const API_BASE_URL = 'https://bi-kalam.ir';

async function getCsrfToken() {
  try {
    const res = await fetch(`${API_BASE_URL}/get_csrf.php`, { credentials: 'include', cache: 'no-store' });
    const data = await res.json();
    return data.token || '';
  } catch (e) {
    console.error('خطا در دریافت CSRF:', e);
    return '';
  }
}

async function postWithCsrf(endpoint, formData) {
  try {
    const token = await getCsrfToken();
    if (token) formData.append('csrf_token', token);
    const response = await fetch(`${API_BASE_URL}/${endpoint}`, {
      method: 'POST',
      body: formData,
      credentials: 'include'
    });
    if (!response.ok) {
      if (response.status === 403) {
        return { status: 'error', message: 'اشتراک منقضی' };
      }
      return { status: 'error', message: `خطای سرور (کد ${response.status})` };
    }
    const data = await response.json();
    return data;
  } catch (error) {
    console.error('خطا در درخواست:', error);
    return { status: 'error', message: 'خطا در ارتباط با سرور' };
  }
}

export const MusicAPI = {
  async fetchInitialData() {
    let songs = [], playlists = [], albums = [], artists = [];
    try {
      const songsRes = await fetch(`${API_BASE_URL}/get_songs.php`, { credentials: 'include' });
      if (songsRes.ok) songs = await songsRes.json();
      const playlistsRes = await fetch(`${API_BASE_URL}/get_playlists.php`, { credentials: 'include' });
      if (playlistsRes.ok) playlists = await playlistsRes.json();
      const albumsRes = await fetch(`${API_BASE_URL}/get_albums.php`, { credentials: 'include' });
      if (albumsRes.ok) albums = await albumsRes.json();
      const artistsRes = await fetch(`${API_BASE_URL}/get_artist_playlists.php?limit=20`, { credentials: 'include' });
      if (artistsRes.ok) artists = await artistsRes.json();
      return { songs, playlists, albums, artists };
    } catch (error) {
      console.error("خطای کلی شبکه:", error);
      return { songs: [], playlists: [], albums: [], artists: [] };
    }
  },
  async toggleFavorite(itemId, itemType, action, sourceTable = '') {
    const fd = new FormData();
    fd.append('item_id', itemId);
    fd.append('item_type', itemType);
    fd.append('action', action);
    fd.append('source_table', sourceTable);
    return postWithCsrf('favorite.php', fd);
  },
  async createPlaylist(name) {
    const fd = new FormData();
    fd.append('name', name);
    return postWithCsrf('create_playlist.php', fd);
  },
  async deletePlaylist(id) {
    const fd = new FormData();
    fd.append('id', id);
    return postWithCsrf('delete_playlist.php', fd);
  },
  async changePassword(newPassword) {
    const fd = new FormData();
    fd.append('new_password', newPassword);
    return postWithCsrf('change_password.php', fd);
  }
};
ENDOFFILE
