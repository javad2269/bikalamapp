// app.js - نسخه نهایی با منوی سه‌نقطه هوشمند، حذف مودها، و سه تب فیلتر
import { MusicAPI } from './api.js';

// ===== متغیرهای سراسری =====
let songs = [];
let playlistsData = [];
let albumsData = [];
let artistsData = [];
let currentPlaylistContext = [];
let currentSourceName = "تک آهنگ‌ها";
let currentSourceId = "all";
let currentTrackIndex = -1;
let currentPlayingSongId = null;
let isPlaying = false;
let audioReadyListener = null;
let wakeLock = null;
let saveTimeout = null;
let restoreRetryCount = 0;

const audio = document.getElementById('main-audio');
window.audio = audio;

window.currentTracksPage = 1;
window.totalTracksPages = 1;
window.currentPageTracks = [];
window.currentPlaylistsPage = 1;
window.totalPlaylistsPages = 1;
window.currentAlbumsPage = 1;
window.totalAlbumsPages = 1;
window.currentArtistsPage = 1;
window.totalArtistsPages = 1;

// ===== متغیر سراسری وضعیت سیستم اشتراک =====
window.subscriptionSystemEnabled = true;

// ===== متغیرهای علاقه‌مندی‌ها =====
let favoriteTracksData = [];
let favoriteAlbumsData = [];
let favoritePlaylistsData = [];
let favoriteArtistsData = [];
window.favoriteTracksData = favoriteTracksData;
window.favoriteAlbumsData = favoriteAlbumsData;
window.favoritePlaylistsData = favoritePlaylistsData;
window.favoriteArtistsData = favoriteArtistsData;

// ============================================================
// ===== جلوگیری از کلیک راست و long-press =====
// ============================================================
document.addEventListener('contextmenu', function(e) {
    e.preventDefault();
    return false;
}, { passive: false });

document.addEventListener('touchstart', function(e) {
    // فقط اجازه می‌دهیم که منوی context ظاهر نشود
}, { passive: true });

// ============================================================
// ===== توابع ذخیره و بازیابی وضعیت پلیر =====
// ============================================================

const PLAYER_STATE_KEY = 'music_player_state';


// تابع کمکی برای تبدیل HTTP به HTTPS (جلوگیری از خطای Mixed Content)
function ensureHttps(url) {
    if (!url) return url;
    return url.replace(/^http:\/\//i, 'https://');
}

// تابع کمکی برای تبدیل HTTP به HTTPS
function ensureHttps(url) {
    if (!url) return url;
    return url.replace(/^http:\/\//i, 'https://');
}

// 🟢 تابع جدید: تا زمانی که SSL دامنه دانلود نامعتبر است، پخش از طریق پروکسی سرور اصلی
const USE_STREAM_PROXY = true; // ⚠️ بعد از نصب SSL معتبر روی dl-bikalam.ir این را false کنید
function toSafeStreamUrl(url) {
    if (!url) return url;
    try {
        const u = new URL(url, location.href);
        if (USE_STREAM_PROXY && /(^|\.)dl-bikalam\.ir$/i.test(u.hostname)) {
            return 'proxy_stream.php?url=' + encodeURIComponent(u.href);
        }
        return ensureHttps(u.href);
    } catch (e) {
        return url;
    }
}

function savePlayerState() {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        try {
            const state = {
                currentPlaylistContext: currentPlaylistContext.map(track => ({
                    id: track.id,
                    name: track.name,
                    artist: track.artist,
                    cover: track.cover || '',
                    path: track.path,
                    duration: track.duration || '00:00',
                    source_table: track.source_table || 'music_trak_v2',
                    isFavorite: track.isFavorite || false
                })),
                currentTrackIndex: currentTrackIndex,
                currentSourceName: currentSourceName,
                currentSourceId: currentSourceId,
                currentTime: audio ? audio.currentTime : 0,
                isPlaying: false
            };
            localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(state));
        } catch (e) {
            console.warn('Failed to save player state:', e);
        }
        saveTimeout = null;
    }, 500);
}

function loadPlayerState() {
    try {
        const raw = localStorage.getItem(PLAYER_STATE_KEY);
        if (!raw) return null;
        const state = JSON.parse(raw);
        if (!state.currentPlaylistContext || !Array.isArray(state.currentPlaylistContext)) {
            return null;
        }
        state.currentPlaylistContext = state.currentPlaylistContext.filter(track => track.path && track.path.trim() !== '');
        if (state.currentPlaylistContext.length === 0) {
            return null;
        }
        if (typeof state.currentTrackIndex !== 'number' || state.currentTrackIndex < 0 || state.currentTrackIndex >= state.currentPlaylistContext.length) {
            state.currentTrackIndex = 0;
        }
        return state;
    } catch (e) {
        console.warn('Failed to load player state:', e);
        return null;
    }
}

function clearPlayerState() {
    localStorage.removeItem(PLAYER_STATE_KEY);
}

function clearQueue() {
    if (audio) {
        audio.pause();
        audio.src = '';
        audio.load();
    }
    currentPlaylistContext = [];
    currentTrackIndex = -1;
    currentSourceName = '';
    currentSourceId = 'all';
    currentPlayingSongId = null;
    isPlaying = false;
    updateQueueUI();
    const mini = document.getElementById('mini-player');
    if (mini) mini.classList.remove('show');
    clearPlayerState();
    updatePlayButtons();
}
window.clearQueue = clearQueue;

function waitForAudioReady(timeout = 10000) {
    return new Promise((resolve, reject) => {
        if (!audio) return reject('Audio element not found');
        if (audio.readyState >= 2) {
            return resolve();
        }
        const onCanPlay = () => {
            audio.removeEventListener('canplay', onCanPlay);
            clearTimeout(timer);
            resolve();
        };
        audio.addEventListener('canplay', onCanPlay);
        const timer = setTimeout(() => {
            audio.removeEventListener('canplay', onCanPlay);
            reject('Timeout waiting for audio ready');
        }, timeout);
    });
}

async function checkUserStatus() {
    // 🟢 اگر سیستم اشتراک غیرفعال است، همه کاربران مجاز هستند
    if (window.subscriptionSystemEnabled === false) {
        return { loggedIn: true, subscribed: true };
    }

    try {
        const res = await fetch('get_user_info.php', { credentials: 'include' });
        const data = await res.json();
        
        // به‌روزرسانی متغیر سراسری از پاسخ سرور
        if (data.data && data.data.subscription_system_enabled !== undefined) {
            window.subscriptionSystemEnabled = data.data.subscription_system_enabled;
        }

        // 🟢 بررسی مجدد بعد از دریافت از سرور
        if (window.subscriptionSystemEnabled === false) {
            return { loggedIn: true, subscribed: true };
        }

        if (data.status !== 'success') {
            return { loggedIn: false, subscribed: false };
        }
        
        return {
            loggedIn: true,
            subscribed: data.data.subscription_valid === true
        };
    } catch (e) {
        console.error('Error checking user status:', e);
        // در صورت خطا، اگر سیستم اشتراک غیرفعال است، کاربر را مسدود نکن
        if (window.subscriptionSystemEnabled === false) {
            return { loggedIn: true, subscribed: true };
        }
        return { loggedIn: false, subscribed: false };
    }
}
async function restorePlayerState() {
    // 🟢 اگر سیستم اشتراک غیرفعال است، هیچ بررسی لاگین/اشتراکی انجام نده
    if (window.subscriptionSystemEnabled !== false) {
        const status = await checkUserStatus();
        if (!status.loggedIn) {
            console.log('🔴 کاربر وارد نشده – پلیر غیرفعال');
            clearPlayerState();
            clearQueue();
            return false;
        }
        if (!status.subscribed) {
            console.log('🔴 اشتراک کاربر منقضی – پلیر غیرفعال');
            clearPlayerState();
            clearQueue();
            ToastMobile('warning', 'اشتراک شما به پایان رسیده است.');
            window.handleNavigation('page-buy-subscription', null);
            return false;
        }
    }
    const state = loadPlayerState();
    if (!state) return false;
    try {
        currentPlaylistContext = state.currentPlaylistContext;
        currentTrackIndex = state.currentTrackIndex;
        currentSourceName = state.currentSourceName || 'تک آهنگ‌ها';
        currentSourceId = state.currentSourceId || 'restored';
        const track = currentPlaylistContext[currentTrackIndex];
        if (!track || !track.path) {
            if (currentPlaylistContext.length > 0) {
                currentTrackIndex = 0;
                const fallbackTrack = currentPlaylistContext[0];
                if (fallbackTrack && fallbackTrack.path) loadTrackWithoutPlay(fallbackTrack);
                else return false;
            } else return false;
        } else {
            loadTrackWithoutPlay(track);
        }
        if (audio && state.currentTime !== undefined && state.currentTime > 0) {
            audio.currentTime = Math.min(state.currentTime, audio.duration || 0);
        }
        updateQueueUI();
        syncPlayingVisuals();
        updatePlayerUI(track || currentPlaylistContext[currentTrackIndex]);
        pauseTrackUI();
        if (audio) audio.pause();
        const mini = document.getElementById('mini-player');
        if (mini) mini.classList.add('show');
        console.log('✅ وضعیت پلیر بازیابی شد (حالت مکث)');
        updatePlayButtons();
        return true;
    } catch (e) {
        console.error('Error restoring player state:', e);
        return false;
    }
}
function loadTrackWithoutPlay(track) {
    if (!track || !track.path) return;
    if (audioReadyListener) {
        audio.removeEventListener('canplay', audioReadyListener);
        audioReadyListener = null;
    }
    audio.pause();
    audio.currentTime = 0;
audio.src = toSafeStreamUrl(track.path);
    currentPlayingSongId = track.id;
    updatePlayerUI(track);
    updatePlayButtons();
}

function updatePlayerUI(track) {
    if (!track) return;
    const pTitle = document.getElementById('player-title');
    if (pTitle) pTitle.textContent = track.name;
    const pArtist = document.getElementById('player-artist');
    if (pArtist) pArtist.textContent = track.artist;
    const pSource = document.getElementById('player-source');
    if (pSource) pSource.textContent = `(پخش از: ${currentSourceName})`;
    const pCover = document.getElementById('player-cover');
    if (pCover) {
        pCover.src = track.cover || '';
        pCover.classList.remove('pulse', 'pulse-paused');
        if (isPlaying) {
            pCover.classList.add('pulse');
        } else {
            pCover.classList.add('pulse-paused');
        }
    }
    const mTitle = document.getElementById('mini-title');
    if (mTitle) mTitle.textContent = track.name;
    const mArtist = document.getElementById('mini-artist');
    if (mArtist) mArtist.innerHTML = `${escapeHtml(track.artist)} • <span style="color:var(--accent-2)">${escapeHtml(currentSourceName)}</span>`;
    const mCover = document.getElementById('mini-cover');
    if (mCover) mCover.src = track.cover;
    const sBar = document.getElementById('seek-bar');
    if (sBar) sBar.value = 0;
    document.getElementById('current-time').textContent = '00:00';
    document.getElementById('duration-time').textContent = track.duration || '00:00';
    const playerFavBtn = document.getElementById('player-fav-btn');
    if (playerFavBtn) {
        const isFav = track.isFavorite || false;
        playerFavBtn.textContent = isFav ? '❤️' : '🖤';
        playerFavBtn.classList.toggle('fav-active', isFav);
    }
    updatePlayButtons();
}

function pauseTrackUI() {
    const playBtn = document.getElementById('play-btn');
    if (playBtn) playBtn.textContent = '▶';
    const miniPlayBtn = document.getElementById('mini-play-btn');
    if (miniPlayBtn) miniPlayBtn.textContent = '▶';
    const pCover = document.getElementById('player-cover');
    if (pCover) {
        pCover.classList.remove('pulse');
        pCover.classList.add('pulse-paused');
    }
    document.querySelectorAll('.ring').forEach(r => {
        r.classList.add('paused');
        r.style.animationPlayState = 'paused';
    });
    const eq = document.getElementById('equalizer');
    if (eq) eq.classList.add('paused');
    if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
    }
    isPlaying = false;
    updatePlayButtons();
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>]/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;' }[m]));
}

function ToastMobile(icon, title) {
    if (typeof Swal !== 'undefined') {
        Swal.mixin({
            toast: true,
            position: "bottom",
            showConfirmButton: false,
            timer: 1800,
            width: '220px',
            padding: '4px 8px',
            background: 'var(--bg-glass)',
            color: 'var(--text-primary)',
            customClass: {
                popup: 'toast-popup',
                container: 'toast-container'
            }
        }).fire({ icon, title });
    } else console.log(`[Toast] ${icon}: ${title}`);
}

async function requestWakeLock() {
    if ('wakeLock' in navigator && !wakeLock) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
            console.log('Wake Lock active');
            document.addEventListener('visibilitychange', handleVisibilityChange);
        } catch (err) { console.warn('Wake Lock failed:', err); }
    }
}

function releaseWakeLock() {
    if (wakeLock) {
        wakeLock.release().then(() => { wakeLock = null; console.log('Wake Lock released'); }).catch(console.warn);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
}

function handleVisibilityChange() {
    if (document.visibilityState === 'visible' && isPlaying && !wakeLock) requestWakeLock();
}

async function fetchWithErrorHandling(url, options = {}) {
    try {
        const response = await fetch(url, { credentials: 'include', ...options });
        if (!response.ok) {
            // 🟢 فقط در صورتی که سیستم اشتراک فعال است، خطای 403 را چک کن
            if (response.status === 403 && window.subscriptionSystemEnabled !== false) {
                ToastMobile('warning', 'اشتراک شما به پایان رسیده است.');
                window.handleNavigation('page-buy-subscription', null);
                return null;
            }
            const text = await response.text();
            try {
                const json = JSON.parse(text);
                return json;
            } catch (e) {
                return { status: 'error', message: text };
            }
        }
        return await response.json();
    } catch (error) {
        console.error('Error in fetch:', error);
        ToastMobile('error', 'خطا در ارتباط با سرور');
        return null;
    }
}

async function downloadTrack(song, event) {
    if (event) event.stopPropagation();
    
    // اگر path خالی بود، با id دریافت کن
    let trackPath = song.path;
    if (!trackPath && song.id) {
        try {
            const res = await fetch(`get_track_path.php?id=${song.id}`, { credentials: 'include' });
            const data = await res.json();
            if (data.path) {
                trackPath = data.path;
            } else {
                ToastMobile('error', 'مسیر آهنگ یافت نشد');
                return;
            }
        } catch (e) {
            console.error('Error fetching track path for download:', e);
            ToastMobile('error', 'خطا در دریافت مسیر آهنگ');
            return;
        }
    }
    
    if (!trackPath) {
        ToastMobile('error', 'آهنگ معتبر نیست');
        return;
    }
    
    // ادامه کد دانلود با trackPath
    try {
        let domain = window.location.hostname;
let fileName = `${song.name || 'track'}-cafebazaar.ir-ir.bi_kalam.twa.mp3`;        fileName = fileName.replace(/[\\/:*?"<>|]/g, '_');
        const proxyUrl = `proxy_download.php?url=${encodeURIComponent(trackPath)}&filename=${encodeURIComponent(fileName)}`;
        ToastMobile('info', 'در حال دانلود...');
        const response = await fetch(proxyUrl, { credentials: 'include' });
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText || 'خطا در دانلود');
        }
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        ToastMobile('success', 'دانلود شروع شد');
    } catch (e) {
        console.error('Download error:', e);
        ToastMobile('error', 'خطا در دانلود: ' + e.message);
    }
}
window.downloadTrack = downloadTrack;

function setPlayerOpen(open) {
    if (open) document.body.classList.add('player-open');
    else document.body.classList.remove('player-open');
}

function openPlayerScreen() {
    const player = document.getElementById('player-screen');
    if (player) {
        player.classList.add('active');
        setPlayerOpen(true);
    }
}

function closePlayerScreen() {
    const player = document.getElementById('player-screen');
    if (player) {
        player.classList.remove('active');
        setPlayerOpen(false);
    }
}

function navigateTo(pageId) {
    const page = document.getElementById(pageId);
    if (page) {
        document.querySelectorAll('.app-page').forEach(p => p.classList.remove('active'));
        page.classList.add('active');
    }
}

window.handleNav = function(pageId, btn) {
    navigateTo(pageId);
    document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
    if (btn) btn.classList.add('active');
    if (pageId === 'page-home') renderHomePage();
};

function updateAllFavoriteButtons() {
    const allSongs = window.globalSongs || [];
    const allAlbums = window.globalAlbums || [];
    const allPlaylists = window.globalPlaylists || [];
    const allArtists = window.globalArtists || [];
    
    allSongs.forEach(song => {
        document.querySelectorAll(`.fav-btn-${song.id}`).forEach(btn => {
            btn.textContent = song.isFavorite ? '❤️' : '🖤';
            btn.classList.toggle('fav-active', song.isFavorite);
        });
        // به‌روزرسانی آیتم‌های منوی سه‌نقطه
        document.querySelectorAll(`.fav-dropdown-item-${song.id}`).forEach(item => {
            item.innerHTML = song.isFavorite ? '❤️ علاقه‌مندی' : '🖤 علاقه‌مندی';
        });
    });
    allAlbums.forEach(album => {
        document.querySelectorAll(`.fav-btn-${album.id}`).forEach(btn => {
            btn.textContent = album.isFavorite ? '❤️' : '🖤';
            btn.classList.toggle('fav-active', album.isFavorite);
        });
    });
    allPlaylists.forEach(playlist => {
        document.querySelectorAll(`.fav-btn-${playlist.id}`).forEach(btn => {
            btn.textContent = playlist.isFavorite ? '❤️' : '🖤';
            btn.classList.toggle('fav-active', playlist.isFavorite);
        });
    });
    allArtists.forEach(artist => {
        document.querySelectorAll(`.fav-btn-${artist.id}`).forEach(btn => {
            btn.textContent = artist.isFavorite ? '❤️' : '🖤';
            btn.classList.toggle('fav-active', artist.isFavorite);
        });
    });
    
    const playerFavBtn = document.getElementById('player-fav-btn');
    if (playerFavBtn && currentPlaylistContext.length && currentTrackIndex >= 0) {
        const currentTrack = currentPlaylistContext[currentTrackIndex];
        if (currentTrack) {
            const isFav = currentTrack.isFavorite || false;
            playerFavBtn.textContent = isFav ? '❤️' : '🖤';
            playerFavBtn.classList.toggle('fav-active', isFav);
        }
    }
    
    const detailsFavBtn = document.getElementById('details-fav-btn');
    if (detailsFavBtn && window.currentCollection) {
        const colId = window.currentCollection.id;
        let isFav = false;
        if (window.currentCollection.type === 'track') {
            const s = allSongs.find(s => s.id == colId);
            if (s) isFav = s.isFavorite;
        } else if (window.currentCollection.type === 'album') {
            const a = allAlbums.find(a => a.id == colId);
            if (a) isFav = a.isFavorite;
        } else if (window.currentCollection.type === 'playlist') {
            const p = allPlaylists.find(p => p.id == colId);
            if (p) isFav = p.isFavorite;
        } else if (window.currentCollection.type === 'artist') {
            const a = allArtists.find(a => a.id == colId);
            if (a) isFav = a.isFavorite;
        }
        detailsFavBtn.textContent = isFav ? '❤️' : '🖤';
        detailsFavBtn.classList.toggle('fav-active', isFav);
    }
}
window.updateAllFavoriteButtons = updateAllFavoriteButtons;

window.toggleFavorite = async function(itemId, event, itemType = 'track', sourceTable = '') {
    if (event) event.stopPropagation();
    const userRes = await fetch('get_user_info.php', { credentials: 'include' });
    const userData = await userRes.json();
    if (userData.status !== 'success') {
        ToastMobile('info', 'لطفاً وارد شوید');
        window.handleNavigation('page-login', null);
        return;
    }
    let item = null;
    if (itemType === 'track') {
        item = songs.find(s => s.id == itemId) || window.globalSongs?.find(s => s.id == itemId);
    } else if (itemType === 'album') {
        item = albumsData.find(a => a.id == itemId) || window.globalAlbums?.find(a => a.id == itemId);
    } else if (itemType === 'playlist') {
        item = playlistsData.find(p => p.id == itemId) || window.globalPlaylists?.find(p => p.id == itemId);
    } else if (itemType === 'artist') {
        item = artistsData.find(a => a.id == itemId) || window.globalArtists?.find(a => a.id == itemId);
    }
    if (!item) {
        if (itemType === 'track') {
            item = { id: itemId, isFavorite: false, source_table: sourceTable };
            if (window.globalSongs) window.globalSongs.push(item);
            else songs.push(item);
        } else if (itemType === 'album') {
            item = { id: itemId, isFavorite: false };
            if (window.globalAlbums) window.globalAlbums.push(item);
            else albumsData.push(item);
        } else if (itemType === 'playlist') {
            item = { id: itemId, isFavorite: false };
            if (window.globalPlaylists) window.globalPlaylists.push(item);
            else playlistsData.push(item);
        } else if (itemType === 'artist') {
            item = { id: itemId, isFavorite: false };
            if (window.globalArtists) window.globalArtists.push(item);
            else artistsData.push(item);
        }
    }
    const newState = !item.isFavorite;
    const action = newState ? 'add' : 'remove';
    const result = await MusicAPI.toggleFavorite(itemId, itemType, action, sourceTable);
    if (result.status === 'success') {
        item.isFavorite = newState;
        
        if (itemType === 'track') {
            const trackData = {
                id: item.id,
                name: item.name || item.title || 'بی‌نام',
                artist: item.artist || 'خواننده ناشناس',
                cover: item.cover || item.img || '',
                path: item.path || item.freeUrl || item.mp3_url || '',
                duration: item.duration || '00:00',
                source_table: sourceTable || item.source_table || 'music_trak_v2',
                isFavorite: newState
            };
            if (newState) {
                if (!window.favoriteTracksData.some(f => f.id == itemId)) {
                    window.favoriteTracksData.push(trackData);
                }
            } else {
                window.favoriteTracksData = window.favoriteTracksData.filter(f => f.id != itemId);
            }
        }
        
        if (currentPlaylistContext.length && currentTrackIndex >= 0) {
            const currentTrack = currentPlaylistContext[currentTrackIndex];
            if (currentTrack && currentTrack.id == itemId) {
                currentTrack.isFavorite = newState;
            }
        }
        if (window.globalSongs) {
            const globalSong = window.globalSongs.find(s => s.id == itemId);
            if (globalSong) globalSong.isFavorite = newState;
        }
        
        ToastMobile('success', result.message);
        updateAllFavoriteButtons();
        if (typeof renderProfileFavorites === 'function') {
            renderProfileFavorites();
        }
        await syncFavoritesFromServer();
    } else {
        ToastMobile('error', result.message);
    }
};

window.playAllFromList = function(songList, sourceName, sourceId) {
    if (!songList || songList.length === 0) {
        ToastMobile('info', 'لیست آهنگ‌ها خالی است');
        return;
    }

    const validSongs = songList.filter(track => track.path && track.path.trim() !== '');
    if (validSongs.length === 0) {
        ToastMobile('error', 'هیچ آهنگی با مسیر معتبر وجود ندارد');
        return;
    }

    currentPlaylistContext = validSongs.map(track => ({
        id: track.id || track.id_music || Date.now(),
        name: track.name || track.title || track.name_music || 'بی‌نام',
        artist: track.artist || 'خواننده ناشناس',
        cover: track.cover || track.img || '',
        path: track.path || track.freeUrl || track.mp3_url,
        duration: track.duration || '00:00',
        source_table: track.source_table || 'music_trak_v2',
        isFavorite: track.isFavorite || false
    }));

    currentSourceName = sourceName || 'لیست پخش';
    currentSourceId = sourceId || 'playlist';
    currentTrackIndex = 0;

    try {
        loadAndPlayTrack(currentPlaylistContext[currentTrackIndex]);
        updateQueueUI();
        openPlayerScreen();
        savePlayerState();
        ToastMobile('success', `پخش از: ${sourceName} (${currentPlaylistContext.length} آهنگ)`);
        updatePlayButtons();
    } catch (err) {
        console.error("Error in playAllFromList:", err);
        ToastMobile('error', 'خطا در شروع پخش');
    }
};

function loadAndPlayTrack(track) {
    if (!track || !track.path || !audio) {
        console.warn("Track invalid or missing path", track);
        playNextTrack();
        return;
    }

    try {
        if (audioReadyListener) {
            audio.removeEventListener('canplay', audioReadyListener);
            audioReadyListener = null;
        }

        audio.pause();
        audio.currentTime = 0;
audio.src = toSafeStreamUrl(track.path);

        currentPlayingSongId = track.id;

        const playerFavBtn = document.getElementById('player-fav-btn');
        if (playerFavBtn && track) {
            const isFav = track.isFavorite || false;
            playerFavBtn.textContent = isFav ? '❤️' : '🖤';
            playerFavBtn.classList.toggle('fav-active', isFav);
        }

        const pTitle = document.getElementById('player-title');
        if (pTitle) pTitle.textContent = track.name;
        const pArtist = document.getElementById('player-artist');
        if (pArtist) pArtist.textContent = track.artist;
        const pSource = document.getElementById('player-source');
        if (pSource) pSource.textContent = `(پخش از: ${currentSourceName})`;

        const pCover = document.getElementById('player-cover');
        if (pCover) {
            pCover.src = track.cover || '';
            pCover.classList.remove('pulse', 'pulse-paused');
            if (isPlaying) {
                pCover.classList.add('pulse');
            } else {
                pCover.classList.add('pulse-paused');
            }
        }

        document.querySelectorAll('.ring').forEach(r => {
            r.classList.add('paused');
            r.style.animationPlayState = 'paused';
        });

        const mTitle = document.getElementById('mini-title');
        if (mTitle) mTitle.textContent = track.name;
        const mArtist = document.getElementById('mini-artist');
        if (mArtist) mArtist.innerHTML = `${escapeHtml(track.artist)} • <span style="color:var(--accent-2)">${escapeHtml(currentSourceName)}</span>`;
        const mCover = document.getElementById('mini-cover');
        if (mCover) mCover.src = track.cover;

        const sBar = document.getElementById('seek-bar');
        if (sBar) sBar.value = 0;
        document.getElementById('current-time').textContent = '00:00';
        document.getElementById('duration-time').textContent = track.duration || '00:00';

        syncPlayingVisuals();

        if ('mediaSession' in navigator) {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: track.name || 'در حال پخش',
                artist: track.artist || 'موزیک پلیر',
                album: currentSourceName || '',
                artwork: [
                    { src: track.cover || '', sizes: '512x512', type: 'image/jpeg' }
                ]
            });
            
            navigator.mediaSession.setActionHandler('play', () => { if (!isPlaying) playTrack(); });
            navigator.mediaSession.setActionHandler('pause', () => { if (isPlaying) pauseTrack(); });
            navigator.mediaSession.setActionHandler('previoustrack', () => playPrevTrack());
            navigator.mediaSession.setActionHandler('nexttrack', () => playNextTrack());
            navigator.mediaSession.setActionHandler('seekbackward', (details) => {
                if (audio) audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10));
            });
            navigator.mediaSession.setActionHandler('seekforward', (details) => {
                if (audio && audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + (details.seekOffset || 10));
            });
            navigator.mediaSession.setActionHandler('seekto', (details) => {
                if (audio && details.seekTime) audio.currentTime = details.seekTime;
            });
            navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
        }

        if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
            new Notification(track.name, { body: track.artist, icon: track.cover, tag: 'music' });
        }

        playTrack();
        updatePlayButtons();
    } catch (err) {
        console.error("Error in loadAndPlayTrack:", err);
        ToastMobile('error', 'خطا در بارگذاری آهنگ، رد شدن به بعدی');
        playNextTrack();
    }
}

async function playTrack() {
    if (!audio) return;
    if (!audio.paused && !audio.ended) return;

    requestWakeLock();

    try {
        if (audio.readyState < 2) {
            console.log('⏳ Waiting for audio to be ready...');
            await waitForAudioReady(8000);
        }
        await audio.play();
    } catch (e) {
        console.log("play error", e);
        isPlaying = false;
        const playBtn = document.getElementById('play-btn');
        if (playBtn) playBtn.textContent = '▶';
        const pCover = document.getElementById('player-cover');
        if (pCover) {
            pCover.classList.remove('pulse');
            pCover.classList.add('pulse-paused');
        }
        document.querySelectorAll('.ring').forEach(r => r.classList.add('paused'));
        const eq = document.getElementById('equalizer');
        if (eq) eq.classList.add('paused');
        const miniPlayBtn = document.getElementById('mini-play-btn');
        if (miniPlayBtn) miniPlayBtn.textContent = '▶';
        updatePlayButtons();
        return;
    }

    isPlaying = true;
    const playBtn = document.getElementById('play-btn');
    if (playBtn) playBtn.textContent = '⏸';
    const miniPlayBtn = document.getElementById('mini-play-btn');
    if (miniPlayBtn) miniPlayBtn.textContent = '⏸';
    const pCover = document.getElementById('player-cover');
    if (pCover) {
        pCover.classList.remove('pulse-paused');
        pCover.classList.add('pulse');
    }
    document.querySelectorAll('.ring').forEach(r => {
        r.classList.remove('paused');
        r.style.animationPlayState = 'running';
    });
    const eq = document.getElementById('equalizer');
    if (eq) eq.classList.remove('paused');
    const mini = document.getElementById('mini-player');
    if (mini) mini.classList.add('show');
    if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
    }
    savePlayerState();
    updatePlayButtons();
}
window.playTrack = playTrack;

function pauseTrack() {
    if (!audio) return;
    audio.pause();
    isPlaying = false;

    const playBtn = document.getElementById('play-btn');
    if (playBtn) playBtn.textContent = '▶';
    const miniPlayBtn = document.getElementById('mini-play-btn');
    if (miniPlayBtn) miniPlayBtn.textContent = '▶';
    const pCover = document.getElementById('player-cover');
    if (pCover) {
        pCover.classList.remove('pulse');
        pCover.classList.add('pulse-paused');
    }
    document.querySelectorAll('.ring').forEach(r => {
        r.classList.add('paused');
        r.style.animationPlayState = 'paused';
    });
    const eq = document.getElementById('equalizer');
    if (eq) eq.classList.add('paused');

    releaseWakeLock();

    const mini = document.getElementById('mini-player');
    if (mini && currentPlaylistContext.length === 0) {
        mini.classList.remove('show');
    }

    if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
    }
    savePlayerState();
    updatePlayButtons();
}

function playNextTrack() {
    if (currentPlaylistContext.length === 0) return;
    let nextIndex = currentTrackIndex + 1;
    while (nextIndex < currentPlaylistContext.length) {
        const nextTrack = currentPlaylistContext[nextIndex];
        if (nextTrack && nextTrack.path && nextTrack.path.trim() !== '') {
            currentTrackIndex = nextIndex;
            loadAndPlayTrack(nextTrack);
            updateQueueUI();
            savePlayerState();
            updatePlayButtons();
            return;
        }
        nextIndex++;
    }
    pauseTrack();
    ToastMobile('info', 'پایان لیست پخش');
}

function playPrevTrack() {
    if (currentPlaylistContext.length === 0) return;
    let prevIndex = currentTrackIndex - 1;
    while (prevIndex >= 0) {
        const prevTrack = currentPlaylistContext[prevIndex];
        if (prevTrack && prevTrack.path && prevTrack.path.trim() !== '') {
            currentTrackIndex = prevIndex;
            loadAndPlayTrack(prevTrack);
            updateQueueUI();
            savePlayerState();
            updatePlayButtons();
            return;
        }
        prevIndex--;
    }
    ToastMobile('info', 'اولین آهنگ است');
}

window.addToQueue = function(song, event) {
    if (event) event.stopPropagation();
    if (!song || !song.path) { ToastMobile('error', 'آهنگ معتبر نیست'); return; }
    const wasEmpty = currentPlaylistContext.length === 0;
    currentPlaylistContext.push(song);
    updateQueueUI();
    if (wasEmpty) {
        currentTrackIndex = 0;
        loadAndPlayTrack(song);
        openPlayerScreen();
        ToastMobile('success', 'در حال پخش آهنگ اضافه شده');
    } else {
        ToastMobile('success', 'به صف پخش اضافه شد');
    }
    savePlayerState();
    updatePlayButtons();
};

window.clearQueue = function() {
    pauseTrack();
    if (audio) { audio.pause(); audio.src = ""; audio.load(); }
    releaseWakeLock();
    currentPlaylistContext = [];
    currentTrackIndex = -1;
    currentSourceName = "";
    currentSourceId = "all";
    currentPlayingSongId = null;
    updateQueueUI();
    const playerTitle = document.getElementById('player-title'); if (playerTitle) playerTitle.textContent = "هیچ آهنگی در صف نیست";
    const playerArtist = document.getElementById('player-artist'); if (playerArtist) playerArtist.textContent = "---";
    const playerCover = document.getElementById('player-cover'); if (playerCover) { playerCover.src = ""; playerCover.classList.remove('pulse', 'pulse-paused'); }
    document.querySelectorAll('.ring').forEach(r => r.classList.add('paused'));
    const eq = document.getElementById('equalizer');
    if (eq) eq.classList.add('paused');
    const miniTitle = document.getElementById('mini-title'); if (miniTitle) miniTitle.textContent = "هیچ آهنگی پخش نمی‌شود";
    const miniArtist = document.getElementById('mini-artist'); if (miniArtist) miniArtist.textContent = "---";
    const miniCover = document.getElementById('mini-cover'); if (miniCover) miniCover.src = "";
    const seekBar = document.getElementById('seek-bar'); if (seekBar) seekBar.value = 0;
    syncPlayingVisuals();
    const queuePanel = document.getElementById('queue-panel'); if (queuePanel) queuePanel.classList.remove('active');
    closePlayerScreen();
    const mini = document.getElementById('mini-player');
    if (mini) mini.classList.remove('show');
    clearPlayerState();
    ToastMobile('success', 'لیست پخش پاک شد');
    updatePlayButtons();
};

window.removeFromQueue = function(index, event) {
    if (event) event.stopPropagation();
    if (currentPlaylistContext.length === 0) return;
    if (currentPlaylistContext.length === 1) { window.clearQueue(); return; }
    currentPlaylistContext.splice(index, 1);
    if (index < currentTrackIndex) currentTrackIndex--;
    else if (index === currentTrackIndex) {
        if (currentTrackIndex >= currentPlaylistContext.length) currentTrackIndex = 0;
        if (currentPlaylistContext.length > 0) loadAndPlayTrack(currentPlaylistContext[currentTrackIndex]);
        else window.clearQueue();
    }
    updateQueueUI();
    savePlayerState();
    ToastMobile('success', 'آهنگ حذف شد');
    updatePlayButtons();
};

// ============================================================
// ===== تابع openDetails با بارگذاری نظرات و تنظیم دکمه علاقه‌مندی =====
// ============================================================
async function openDetails(collection) {
    const activePage = document.querySelector('.app-page.active');
    if (activePage) {
        window.prevPageId = activePage.id;
        if (window.prevPageId === 'page-all-tracks') window.prevPageNumber = window.currentTracksPage || 1;
        else if (window.prevPageId === 'page-all-playlists') window.prevPageNumber = window.currentPlaylistsPage || 1;
        else if (window.prevPageId === 'page-all-albums') window.prevPageNumber = window.currentAlbumsPage || 1;
        else if (window.prevPageId === 'page-all-artists') window.prevPageNumber = window.currentArtistsPage || 1;
        else window.prevPageNumber = 1;
    }

    ToastMobile('info', 'در حال بارگذاری آهنگ‌ها...');
    window.currentCollection = collection;
    
    let prefixedId = '';
    if (collection.type === 'album') prefixedId = 'a' + collection.id;
    else if (collection.type === 'playlist') prefixedId = 'p' + collection.id;
    else if (collection.type === 'artist') prefixedId = 'h' + collection.id;
    else if (collection.type === 'track') prefixedId = 't' + collection.id;
    else if (collection.type === 'user_playlist') prefixedId = 'u' + collection.id;
    else prefixedId = collection.id;
    
    const result = await fetchWithErrorHandling(`get_details.php?id=${prefixedId}&type=${collection.type}`);
    if (!result) return;
    
    let filteredSongs = [];
    let coverImg = collection.img || '';
    let titleText = collection.title || '';
    
    if (Array.isArray(result)) {
        filteredSongs = result;
    } else if (result.tracks && Array.isArray(result.tracks)) {
        filteredSongs = result.tracks;
        coverImg = result.cover || collection.img || '';
        titleText = result.title || collection.title || '';
    } else {
        filteredSongs = result;
    }
    
    const detailsTitle = document.getElementById('details-title');
    if (detailsTitle) detailsTitle.textContent = titleText;
    
    const detailsImg = document.getElementById('details-img');
    if (detailsImg) {
        detailsImg.src = coverImg;
        detailsImg.style.width = '150px';
        detailsImg.style.height = '150px';
        detailsImg.style.objectFit = 'cover';
    }
    
    const listContainer = document.getElementById('details-tracks-list');
    if (listContainer) {
        listContainer.innerHTML = '';
        if (!filteredSongs || filteredSongs.length === 0) {
            listContainer.innerHTML = '<p style="color:var(--text-secondary); text-align:center; padding:20px;">هیچ آهنگی در این مجموعه وجود ندارد.</p>';
            document.getElementById('details-play-all').style.display = 'none';
        } else {
            const playAllBtn = document.getElementById('details-play-all');
            playAllBtn.style.display = 'block';
            playAllBtn.onclick = () => window.playAllFromList(filteredSongs, `${collection.type} ${titleText}`, collection.id);
            
            filteredSongs.forEach((song, idx) => {
                if (collection.type === 'track' && !song.post_id) {
                    song.post_id = collection.id;
                }
                listContainer.appendChild(createTrackRowHTML(song, idx, filteredSongs, `${collection.type} ${titleText}`, collection.id));
            });
            if (typeof window.updateAllFavoriteButtons === 'function') window.updateAllFavoriteButtons();
        }
    }
    
    const favBtn = document.getElementById('details-fav-btn');
    if (favBtn) {
        if (collection.type === 'track') {
            favBtn.style.display = 'none';
        } else {
            favBtn.style.display = 'block';
            favBtn.className = 'btn-material btn-material-outline btn-material-icon-sm';
            let isFav = false;
            if (collection.type === 'album') {
                const a = (window.globalAlbums || []).find(a => a.id == collection.id);
                if (a) isFav = a.isFavorite;
            } else if (collection.type === 'playlist') {
                const p = (window.globalPlaylists || []).find(p => p.id == collection.id);
                if (p) isFav = p.isFavorite;
            } else if (collection.type === 'artist') {
                const a = (window.globalArtists || []).find(a => a.id == collection.id);
                if (a) isFav = a.isFavorite;
            }
            favBtn.textContent = isFav ? '❤️' : '🖤';
            favBtn.classList.toggle('fav-active', isFav);
            favBtn.setAttribute('data-id', collection.id);
            favBtn.onclick = async () => {
                let sourceTable = '';
                let type = collection.type;
                if (collection.type === 'artist') {
                    sourceTable = 'playlist_v2';
                    type = 'artist';
                } else if (collection.type === 'playlist') {
                    sourceTable = 'playlist_v2';
                }
                await window.toggleFavorite(collection.id, null, type, sourceTable);
            };
        }
    }
    navigateTo('page-details');
    
    if (collection.type && collection.id) {
        setTimeout(() => {
            loadComments(collection.type, collection.id, 1);
        }, 300);
    }
}
window.openDetails = openDetails;

// ============================================================
// ===== createTrackRowHTML با منوی سه‌نقطه هوشمند =====
// ============================================================
function createTrackRowHTML(song, idx, globalList, sourceName = "تک آهنگ‌ها", sourceId = "all") {
    const row = document.createElement('div');
    const songId = song.id || song.id_music || Date.now();
    row.className = `track-row track-row-id-${songId}`;
    if (songId === currentPlayingSongId) row.classList.add('current-playing-song');
    
    const isFav = song.isFavorite ? '❤️' : '🖤';
    const safeName = escapeHtml(song.name || song.title || song.name_music || '');
    const safeArtist = escapeHtml(song.artist || '');
    const safeCover = escapeHtml(song.cover || song.img || '');
    const safePath = escapeHtml(song.path || song.freeUrl || song.mp3_url || '');
    const postId = song.post_id || 0;
    const trackCount = parseInt(song.track_count) || 1;
    const isMiniAlbum = trackCount > 1;
    
    const isCurrentlyPlaying = (songId === currentPlayingSongId && isPlaying);
    const playBtnText = isCurrentlyPlaying ? '⏸' : '▶';
    
    const miniBadge = isMiniAlbum 
        ? `<div class="mini-album-badge">📀 مینی‌آلبوم</div>` 
        : '';
    
    row.innerHTML = `
        <div class="track-click-zone" data-post-id="${postId}" data-is-mini="${isMiniAlbum}">
            <img src="${safeCover}" class="track-cover-img">
            <div class="track-meta">
                <h4>${safeName} <span class="song-playing-indicator">🔊</span></h4>
                <p>${safeArtist}</p>
                ${miniBadge}
            </div>
            <span class="track-duration">${song.duration || '00:00'}</span>
        </div>
        <button class="play-btn-small play-toggle-btn btn-material btn-material-primary btn-material-icon-sm" data-song-id="${songId}" data-url="${safePath}" data-name="${safeName.replace(/'/g, "\\'")}" data-artist="${safeArtist.replace(/'/g, "\\'")}" data-cover="${safeCover}">${playBtnText}</button>
        <div class="track-actions-dropdown">
            <button class="dropdown-toggle btn-material btn-material-outline btn-material-icon-sm">⋮</button>
            <ul class="dropdown-menu">
                <li class="fav-dropdown-item-${songId}" data-action="favorite" data-id="${songId}" data-source="${song.source_table || 'music_trak_v2'}">
                    ${song.isFavorite ? '❤️' : '🖤'} علاقه‌مندی
                </li>
                <li data-action="queue">➕ افزودن به صف</li>
                <li data-action="playlist">📋 افزودن به پلی‌لیست</li>
                <li data-action="download">⬇️ دانلود</li>
            </ul>
        </div>
    `;
    
    // ===== رویداد کلیک روی دکمه پخش =====
    const playBtn = row.querySelector('.play-toggle-btn');
    if (playBtn) {
        playBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            const songId = parseInt(this.dataset.songId);
            const url = this.dataset.url;
            const name = this.dataset.name;
            const artist = this.dataset.artist;
            const cover = this.dataset.cover;
            
            if (songId === currentPlayingSongId && isPlaying) {
                pauseTrack();
                updatePlayButtons();
                return;
            }
            
            let songToPlay = null;
            if (window.globalSongs) {
                songToPlay = window.globalSongs.find(s => s.id == songId);
            }
            if (!songToPlay) {
                songToPlay = {
                    id: songId,
                    name: name || 'بی‌نام',
                    artist: artist || 'خواننده ناشناس',
                    cover: cover || '',
                    path: url,
                    duration: song.duration || '00:00',
                    source_table: 'music_trak_v2',
                    isFavorite: false
                };
            }
            window.playDirectTrack(url, name, artist, cover, 0, songId);
        });
    }
    
    // ===== کلیک روی ناحیه آهنگ =====
    const clickZone = row.querySelector('.track-click-zone');
    clickZone.addEventListener('click', function() {
        const pid = parseInt(this.dataset.postId);
        const isMini = this.dataset.isMini === 'true';
        if (pid > 0 && isMini) {
            window.openDetails({ 
                id: pid, 
                title: song.name || 'مینی آلبوم', 
                img: song.cover || '', 
                type: 'track' 
            });
        } else if (pid > 0) {
            window.openDetails({ 
                id: pid, 
                title: song.name || 'تک آهنگ', 
                img: song.cover || '', 
                type: 'track' 
            });
        } else {
            currentPlaylistContext = [song];
            currentSourceName = `${safeName} (تک آهنگ)`;
            currentSourceId = `single_${songId}`;
            playFromContext(0);
        }
    });
    
    // ===== منوی بازشونده (اصلاح‌شده برای بستن منوهای دیگر) =====
    const dropdownToggle = row.querySelector('.dropdown-toggle');
    const dropdownMenu = row.querySelector('.dropdown-menu');

    dropdownToggle.addEventListener('click', function(e) {
        e.stopPropagation();
        const currentRow = this.closest('.track-row');

        // اگر منوی فعلی باز است، آن را ببند و خارج شو
        if (dropdownMenu.classList.contains('open')) {
            currentRow.classList.remove('dropdown-open');
            dropdownMenu.classList.remove('open');
            // ریست موقعیت‌یابی منو
            dropdownMenu.style.visibility = 'hidden';
            dropdownMenu.style.opacity = '0';
            dropdownMenu.style.position = 'absolute';
            dropdownMenu.style.top = '';
            dropdownMenu.style.left = '';
            dropdownMenu.style.right = '';
            dropdownMenu.style.bottom = '';
            dropdownMenu.style.transformOrigin = '';
            dropdownMenu.style.maxWidth = '';
            dropdownMenu.style.maxHeight = '';
            dropdownMenu.style.overflowY = '';
            return;
        }

        // بستن تمام منوهای باز دیگر
        document.querySelectorAll('.track-row.dropdown-open').forEach(r => {
            r.classList.remove('dropdown-open');
        });
        document.querySelectorAll('.dropdown-menu.open').forEach(m => {
            m.classList.remove('open');
            // ریست موقعیت‌یابی منوهای دیگر
            m.style.visibility = 'hidden';
            m.style.opacity = '0';
            m.style.position = 'absolute';
            m.style.top = '';
            m.style.left = '';
            m.style.right = '';
            m.style.bottom = '';
            m.style.transformOrigin = '';
            m.style.maxWidth = '';
            m.style.maxHeight = '';
            m.style.overflowY = '';
        });

        // باز کردن موقت برای اندازه‌گیری
        dropdownMenu.style.visibility = 'hidden';
        dropdownMenu.style.opacity = '0';
        dropdownMenu.style.display = 'block';
        dropdownMenu.classList.add('open');
        currentRow.classList.add('dropdown-open');

        // اندازه‌گیری فضای موجود
        const btnRect = this.getBoundingClientRect();
        const menuHeight = dropdownMenu.scrollHeight || 180;
        const menuWidth = dropdownMenu.scrollWidth || 200;
        const spaceBelow = window.innerHeight - btnRect.bottom;
        const spaceAbove = btnRect.top;
        const spaceRight = window.innerWidth - btnRect.right;
        const spaceLeft = btnRect.left;

        // تنظیم موقعیت عمودی (بالا یا پایین)
        if (spaceBelow < menuHeight && spaceAbove > menuHeight) {
            dropdownMenu.style.top = 'auto';
            dropdownMenu.style.bottom = 'calc(100% + 6px)';
            dropdownMenu.style.transformOrigin = 'bottom right';
        } else {
            dropdownMenu.style.top = 'calc(100% + 6px)';
            dropdownMenu.style.bottom = 'auto';
            dropdownMenu.style.transformOrigin = 'top right';
        }

        // تنظیم موقعیت افقی (جلوگیری از خروج از صفحه)
        if (spaceRight < menuWidth && spaceLeft > menuWidth) {
            dropdownMenu.style.right = 'auto';
            dropdownMenu.style.left = '0';
            if (spaceBelow < menuHeight && spaceAbove > menuHeight) {
                dropdownMenu.style.transformOrigin = 'bottom left';
            } else {
                dropdownMenu.style.transformOrigin = 'top left';
            }
        } else {
            dropdownMenu.style.right = '0';
            dropdownMenu.style.left = 'auto';
            if (spaceBelow < menuHeight && spaceAbove > menuHeight) {
                dropdownMenu.style.transformOrigin = 'bottom right';
            } else {
                dropdownMenu.style.transformOrigin = 'top right';
            }
        }

        // نمایش منو با موقعیت ثابت
        dropdownMenu.style.visibility = 'visible';
        dropdownMenu.style.opacity = '1';
        dropdownMenu.style.display = '';
        dropdownMenu.style.position = 'fixed';
        dropdownMenu.style.maxWidth = Math.min(menuWidth, window.innerWidth - 20) + 'px';
        dropdownMenu.style.maxHeight = Math.min(menuHeight * 1.5, window.innerHeight - 20) + 'px';
        dropdownMenu.style.overflowY = 'auto';
    });

    // بستن منو با کلیک خارج از ردیف
    document.addEventListener('click', function(e) {
        if (!row.contains(e.target)) {
            row.classList.remove('dropdown-open');
            dropdownMenu.classList.remove('open');
            // ریست موقعیت‌یابی
            dropdownMenu.style.visibility = 'hidden';
            dropdownMenu.style.opacity = '0';
            dropdownMenu.style.position = 'absolute';
            dropdownMenu.style.top = '';
            dropdownMenu.style.left = '';
            dropdownMenu.style.right = '';
            dropdownMenu.style.bottom = '';
            dropdownMenu.style.transformOrigin = '';
            dropdownMenu.style.maxWidth = '';
            dropdownMenu.style.maxHeight = '';
            dropdownMenu.style.overflowY = '';
        }
    });

    // رویدادهای آیتم‌های منو
    dropdownMenu.querySelectorAll('li').forEach(item => {
        item.addEventListener('click', function(e) {
            e.stopPropagation();
            const action = this.dataset.action;
            const songData = {
                id: songId,
                name: safeName,
                artist: safeArtist,
                cover: safeCover,
                path: safePath,
                duration: song.duration || '00:00',
                source_table: song.source_table || 'music_trak_v2',
                isFavorite: song.isFavorite || false
            };

            if (action === 'favorite') {
                const sourceTable = this.dataset.source || 'music_trak_v2';
                window.toggleFavorite(songId, null, 'track', sourceTable);
            } else if (action === 'queue') {
                window.addToQueue(songData, e);
            } else if (action === 'playlist') {
                window.addToPlaylist(songData, e);
            } else if (action === 'download') {
                window.downloadTrack(songData, e);
            }

            // بستن منو پس از انتخاب
            row.classList.remove('dropdown-open');
            dropdownMenu.classList.remove('open');
            dropdownMenu.style.visibility = 'hidden';
            dropdownMenu.style.opacity = '0';
            dropdownMenu.style.position = 'absolute';
            dropdownMenu.style.top = '';
            dropdownMenu.style.left = '';
            dropdownMenu.style.right = '';
            dropdownMenu.style.bottom = '';
            dropdownMenu.style.transformOrigin = '';
            dropdownMenu.style.maxWidth = '';
            dropdownMenu.style.maxHeight = '';
            dropdownMenu.style.overflowY = '';
        });
    });
    
    return row;
}
window.createTrackRowHTML = createTrackRowHTML;
window.createTrackRowForPlaylist = createTrackRowHTML;

// ===== تابع به‌روزرسانی همه دکمه‌های پخش =====
function updatePlayButtons() {
    document.querySelectorAll('.play-toggle-btn').forEach(btn => {
        const songId = parseInt(btn.dataset.songId);
        if (songId === currentPlayingSongId && isPlaying) {
            btn.textContent = '⏸';
        } else {
            btn.textContent = '▶';
        }
    });
}
window.updatePlayButtons = updatePlayButtons;

function syncPlayingVisuals() {
    document.querySelectorAll('.track-row').forEach(r => r.classList.remove('current-playing-song'));
    if (currentPlayingSongId) {
        document.querySelectorAll(`.track-row-id-${currentPlayingSongId}`).forEach(r => r.classList.add('current-playing-song'));
    }
    document.querySelectorAll('.card-item').forEach(c => c.classList.remove('current-playing-collection'));
    if (currentSourceId && currentSourceId !== "all") {
        const targetCard = document.getElementById(`card-${currentSourceId}`);
        if (targetCard) targetCard.classList.add('current-playing-collection');
    }
    updatePlayButtons();
}

// ============================================================
// ===== بارگذاری اسلایدر =====
// ============================================================
async function loadFeaturedSlider() {
    const container = document.getElementById('slider');
    if (!container) return;
    try {
        const res = await fetch('get_featured.php', { credentials: 'include' });
        const items = await res.json();
        if (!items.length) {
            container.innerHTML = '<div style="background:var(--bg-glass); backdrop-filter:blur(12px); height:100%; display:flex; align-items:center; justify-content:center; color:var(--text-secondary); border-radius:var(--radius-lg);">✨ تبلیغات ویژه ✨</div>';
            return;
        }
        container.innerHTML = '';
        items.forEach((item, idx) => {
            const slide = document.createElement('div');
            slide.className = `slide ${idx===0?'active':''}`;
            slide.style.backgroundImage = `url('${item.img||''}')`;
            slide.style.backgroundSize = 'cover';
            slide.style.backgroundPosition = 'center';
            const textDiv = document.createElement('div');
            textDiv.className = 'slide-text';
            let typeText = item.type==='track'?'🎵 تک آهنگ':(item.type==='album'?'📀 آلبوم':(item.type==='playlist'?'📋 پلی‌لیست':(item.type==='url'?'🔗 لینک خارجی':'📋 مجموعه')));
            textDiv.innerHTML = `<h3>${escapeHtml(item.title)}</h3><p>${typeText}</p>`;
            slide.appendChild(textDiv);
            
            slide.addEventListener('click', () => {
                if (item.type === 'url' && item.external_url) {
                    window.open(item.external_url, '_blank');
                    return;
                }
                if (item.type === 'track') {
                    window.playDirectTrack?.(item.path, item.title, 'خواننده', item.img, 0);
                } else {
                    window.openDetails?.({ id: item.id, title: item.title, img: item.img, type: item.type });
                }
            });
            
            container.appendChild(slide);
        });
        startSliderAutoPlay();
    } catch(e) { console.error(e); container.innerHTML = '<div style="background:var(--bg-glass); backdrop-filter:blur(12px); height:100%; display:flex; align-items:center; justify-content:center; color:var(--accent-2); border-radius:var(--radius-lg);">⚠️ خطا</div>'; }
}
window.loadFeaturedSlider = loadFeaturedSlider;

function startSliderAutoPlay() {
    if (window.sliderInterval) clearInterval(window.sliderInterval);
    window.sliderInterval = setInterval(() => {
        const slides = document.querySelectorAll('.slide');
        if (slides.length <= 1) return;
        let activeIdx = Array.from(slides).findIndex(s => s.classList.contains('active'));
        if (activeIdx === -1) activeIdx = 0;
        slides[activeIdx].classList.remove('active');
        slides[(activeIdx+1)%slides.length].classList.add('active');
    }, 5000);
}

function renderHomePage() {
    const plist = document.getElementById('playlists-container');
    if (plist) {
        plist.innerHTML = '';
        playlistsData.forEach(p => {
            const item = document.createElement('div');
            item.className = 'card-item';
            item.id = `card-${p.id}`;
            item.innerHTML = `<div class="playing-badge">🔊 پخش</div><img src="${escapeHtml(p.img || '')}"><p>${escapeHtml(p.title || '')}</p>`;
            item.addEventListener('click', () => openDetails(p));
            plist.appendChild(item);
        });
    }
    const albumsContainer = document.getElementById('albums-container');
    if (albumsContainer) {
        albumsContainer.innerHTML = '';
        albumsData.forEach(album => {
            const item = document.createElement('div');
            item.className = 'card-item';
            item.id = `card-${album.id}`;
            item.innerHTML = `<div class="playing-badge">🔊 پخش</div><img src="${escapeHtml(album.img || '')}"><p>${escapeHtml(album.title || '')}</p>`;
            item.addEventListener('click', () => openDetails(album));
            albumsContainer.appendChild(item);
        });
    }
    const artistsContainer = document.getElementById('artists-container');
    if (artistsContainer && window.globalArtists) {
        artistsContainer.innerHTML = '';
        window.globalArtists.forEach(artist => {
            const item = document.createElement('div');
            item.className = 'card-item';
            item.id = `card-${artist.id}`;
            item.innerHTML = `<div class="playing-badge">🔊 پخش</div><img src="${escapeHtml(artist.img || '')}"><p>${escapeHtml(artist.title || '')}</p>`;
            item.addEventListener('click', () => openDetails({ id: artist.id, title: artist.title, img: artist.img, type: 'artist' }));
            artistsContainer.appendChild(item);
        });
    }
    const tHome = document.getElementById('tracks-container');
    if (tHome) {
        tHome.innerHTML = '';
        songs.forEach((song, idx) => {
            tHome.appendChild(createTrackRowHTML(song, idx, songs, "جدیدترین‌ها", "home_tracks"));
        });
    }
    if (typeof window.loadFeaturedSlider === 'function') window.loadFeaturedSlider();
}

function playFromContext(idx) {
    if (!currentPlaylistContext.length) return;
    currentTrackIndex = idx;
    loadAndPlayTrack(currentPlaylistContext[currentTrackIndex]);
    updateQueueUI();
    openPlayerScreen();
    savePlayerState();
    updatePlayButtons();
}

// ===== تابع به‌روزرسانی صف با دکمه‌های متریال =====
function updateQueueUI() {
    const container = document.getElementById('queue-list-container');
    if (!container) return;
    container.innerHTML = '';
    if (currentPlaylistContext.length === 0) {
        container.innerHTML = '<div style="color:var(--text-secondary); text-align:center; padding:20px;">صف پخش خالی است</div>';
        return;
    }
    currentPlaylistContext.forEach((song, idx) => {
        const item = document.createElement('div');
        item.className = `queue-item ${idx === currentTrackIndex ? 'playing' : ''}`;
        const safeName = escapeHtml(song.name || '');
        item.innerHTML = `
            <div style="display:flex; align-items:center; gap:10px; cursor:pointer; flex:1;">
                <small style="color:var(--accent-2)">${idx === currentTrackIndex ? '🔊' : idx+1}</small>
                <span style="font-size:13px;">${safeName} <small style="color:var(--text-secondary)">(${song.duration || '00:00'})</small></span>
            </div>
            <button class="action-btn btn-material btn-material-outline btn-material-icon-sm remove-queue-btn" style="color:var(--accent-2); font-size:12px;">❌</button>
        `;
        item.querySelector('div').addEventListener('click', () => {
            currentTrackIndex = idx;
            loadAndPlayTrack(currentPlaylistContext[currentTrackIndex]);
            updateQueueUI();
            savePlayerState();
            updatePlayButtons();
        });
        const removeBtn = item.querySelector('.remove-queue-btn');
        removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            window.removeFromQueue(idx, e);
        });
        container.appendChild(item);
    });
}

window.bridgeDirectPlay = function(url, name, artist, cover, tracksArray, targetIndex) {
    if (tracksArray && tracksArray.length > 0) {
        currentPlaylistContext = tracksArray.map(t => ({ 
            id: t.id_music || t.id || Date.now(), 
            name: t.name_music || t.name || t.title || 'بی‌نام', 
            artist: artist || t.artist || 'خواننده ناشناس', 
            cover: cover || t.cover || t.img || '', 
            path: t.freeUrl || t.path || t.mp3_url || url, 
            duration: t.duration || '00:00',
            source_table: t.source_table || 'music_trak_v2',
            isFavorite: t.isFavorite || false
        }));
        currentTrackIndex = targetIndex || 0;
        currentSourceName = "آلبوم اختصاصی";
        currentSourceId = "direct_album";
        loadAndPlayTrack(currentPlaylistContext[currentTrackIndex]);
        updateQueueUI();
        savePlayerState();
        updatePlayButtons();
    } else {
        const singleTrack = { 
            id: Date.now(), 
            name: name || 'بی‌نام', 
            title: name || 'بی‌نام',
            artist: artist || 'خواننده ناشناس', 
            cover: cover || '', 
            path: url,
            duration: '00:00',
            source_table: 'music_trak_v2',
            isFavorite: false
        };
        currentPlaylistContext = [singleTrack];
        currentTrackIndex = 0;
        currentSourceName = "پخش مستقیم";
        loadAndPlayTrack(singleTrack);
        updateQueueUI();
        savePlayerState();
        updatePlayButtons();
    }
};

window.playDirectTrack = function(url, name, artist, cover, index, realId) {
    const trackId = realId || Date.now();
    const singleTrack = { 
        id: trackId,
        name: name || 'بی‌نام', 
        title: name || 'بی‌نام',
        artist: artist || 'خواننده ناشناس', 
        cover: cover || '', 
        path: url,
        duration: '00:00',
        source_table: 'music_trak_v2',
        isFavorite: false
    };
    window.bridgeDirectPlay(url, name, artist, cover, [singleTrack], 0);
};

async function reloadGlobalDataAndRender() {
    try {
        ToastMobile('info', 'در حال به‌روزرسانی اطلاعات...');
        const data = await MusicAPI.fetchInitialData();
        songs = data.songs || [];
        playlistsData = data.playlists || [];
        albumsData = data.albums || [];
        artistsData = data.artists || [];
        window.globalSongs = songs;
        window.globalPlaylists = playlistsData;
        window.globalAlbums = albumsData;
        window.globalArtists = artistsData;
        
        await syncFavoritesFromServer();
        
        renderHomePage();
        updateAllFavoriteButtons();
        if (typeof renderProfileFavorites === 'function') renderProfileFavorites();
        updateQueueUI();
        updatePlayButtons();
        ToastMobile('success', 'اطلاعات به‌روز شد');
    } catch (error) {
        console.error("خطا در reloadGlobalDataAndRender:", error);
        ToastMobile('error', 'مشکل در دریافت اطلاعات');
    }
}
window.reloadAndRenderHome = reloadGlobalDataAndRender;

async function initAppEngine() {
    try {
        const data = await MusicAPI.fetchInitialData();
        songs = data.songs || [];
        playlistsData = data.playlists || [];
        albumsData = data.albums || [];
        artistsData = data.artists || [];
        window.globalSongs = songs;
        window.globalPlaylists = playlistsData;
        window.globalAlbums = albumsData;
        window.globalArtists = artistsData;
        
        await syncFavoritesFromServer();
        
        const homePage = document.getElementById('page-home');
        if (homePage && homePage.classList.contains('active')) {
            renderHomePage();
            updateAllFavoriteButtons();
            updatePlayButtons();
        }
        updateQueueUI();
    } catch (error) {
        console.error("خطا در اجرای اولیه: ", error);
        ToastMobile('error', 'خطا در بارگذاری اولیه');
    }
}

function formatTime(secs) {
    if (isNaN(secs)) return "00:00";
    let m = Math.floor(secs/60), s = Math.floor(secs%60);
    return `${m<10?'0'+m:m}:${s<10?'0'+s:s}`;
}

// ============================================================
// ===== سیستم نظرات با SweetAlert =====
// ============================================================

let currentComments = [];
let commentsPage = 1;
let commentsTotalPages = 1;
const COMMENTS_PER_PAGE = 5;

async function openCommentModal(itemType, itemId) {
    const userRes = await fetch('get_user_info.php', { credentials: 'include' });
    const userData = await userRes.json();
    if (userData.status !== 'success') {
        ToastMobile('warning', 'برای ثبت نظر لطفاً وارد شوید');
        window.handleNavigation('page-login', null);
        return;
    }

    const { value: formValues } = await Swal.fire({
        title: '💬 ثبت نظر',
        html: `
            <div style="text-align:right;">
                <label style="display:block; margin-bottom:6px; font-weight:600; color:var(--text-primary);">متن نظر <span style="color:var(--accent-2);">*</span></label>
                <textarea id="swal-comment" class="swal2-input" placeholder="نظر خود را بنویسید..." style="min-height:80px; resize:vertical; direction:rtl;"></textarea>
                <label style="display:block; margin-top:12px; margin-bottom:6px; font-weight:600; color:var(--text-primary);">امتیاز (اختیاری)</label>
                <select id="swal-rating" class="swal2-input" style="direction:rtl;">
                    <option value="">بدون امتیاز</option>
                    <option value="5">⭐⭐⭐⭐⭐ (۵)</option>
                    <option value="4">⭐⭐⭐⭐ (۴)</option>
                    <option value="3">⭐⭐⭐ (۳)</option>
                    <option value="2">⭐⭐ (۲)</option>
                    <option value="1">⭐ (۱)</option>
                </select>
            </div>
        `,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: '📨 ارسال نظر',
        cancelButtonText: 'انصراف',
        background: 'var(--bg-glass)',
        color: 'var(--text-primary)',
        confirmButtonColor: '#1abc9c',
        cancelButtonColor: '#555',
        preConfirm: () => {
            const comment = document.getElementById('swal-comment').value.trim();
            const rating = document.getElementById('swal-rating').value;
            if (!comment || comment.length < 3) {
                Swal.showValidationMessage('لطفاً حداقل ۳ کاراکتر وارد کنید');
                return false;
            }
            if (comment.length > 1000) {
                Swal.showValidationMessage('نظر نمی‌تواند بیشتر از ۱۰۰۰ کاراکتر باشد');
                return false;
            }
            return { comment, rating: rating ? parseInt(rating) : null };
        },
        willOpen: () => {
            document.querySelector('.swal2-modal').style.direction = 'rtl';
        }
    });

    if (formValues) {
        const { comment, rating } = formValues;
        
        const csrfRes = await fetch('get_csrf.php', { credentials: 'include' });
        const csrfData = await csrfRes.json();
        const csrfToken = csrfData.token || '';
        
        const formData = new FormData();
        formData.append('item_type', itemType);
        formData.append('item_id', itemId);
        formData.append('comment', comment);
        formData.append('rating', rating || '');
        formData.append('csrf_token', csrfToken);
        
        Swal.fire({
            title: 'در حال ارسال...',
            allowOutsideClick: false,
            didOpen: () => { Swal.showLoading(); }
        });
        
        try {
            const res = await fetch('comment.php', {
                method: 'POST',
                body: formData,
                credentials: 'include'
            });
            const result = await res.json();
            
            Swal.close();
            
            if (result.status === 'success') {
                Swal.fire({
                    icon: 'success',
                    title: '✅ نظر شما ثبت شد',
                    text: 'پس از تأیید مدیر در این بخش نمایش داده می‌شود.',
                    background: 'var(--bg-glass)',
                    color: 'var(--text-primary)',
                    confirmButtonColor: '#1abc9c'
                });
                setTimeout(() => loadComments(itemType, itemId, 1), 1000);
            } else {
                Swal.fire({
                    icon: 'error',
                    title: '❌ خطا',
                    text: result.message || 'مشکل در ثبت نظر',
                    background: 'var(--bg-glass)',
                    color: 'var(--text-primary)',
                    confirmButtonColor: '#1abc9c'
                });
            }
        } catch (e) {
            Swal.close();
            Swal.fire({
                icon: 'error',
                title: '❌ خطا',
                text: 'مشکل در ارتباط با سرور',
                background: 'var(--bg-glass)',
                color: 'var(--text-primary)',
                confirmButtonColor: '#1abc9c'
            });
        }
    }
}

async function loadComments(itemType, itemId, page = 1) {
    const container = document.getElementById('comments-container');
    if (!container) return;
    
    container.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-secondary);">در حال بارگذاری نظرات...</div>';
    
    try {
        const res = await fetch(`get_comments.php?type=${itemType}&id=${itemId}&page=${page}&limit=${COMMENTS_PER_PAGE}`, {
            credentials: 'include'
        });
        const data = await res.json();
        
        if (data.error) {
            container.innerHTML = `<p style="color:var(--accent-2); text-align:center;">${data.error}</p>`;
            return;
        }
        
        currentComments = data.data || [];
        commentsPage = data.page || 1;
        commentsTotalPages = data.totalPages || 1;
        
        renderComments(data, itemType, itemId);
    } catch (e) {
        console.error('Error loading comments:', e);
        container.innerHTML = '<p style="color:var(--accent-2); text-align:center;">خطا در بارگذاری نظرات</p>';
    }
}

function renderComments(data, itemType, itemId) {
    const container = document.getElementById('comments-container');
    if (!container) return;
    
    let html = '';
    
    if (data.total_ratings > 0) {
        html += `
            <div style="display:flex; align-items:center; gap:12px; padding:10px 0; border-bottom:1px solid var(--glass-border); margin-bottom:12px;">
                <span style="font-size:20px; font-weight:700; color:var(--accent);">${data.avg_rating}</span>
                <span style="color:var(--text-secondary);">⭐ (${data.total_ratings} امتیاز)</span>
            </div>
        `;
    }
    
    if (data.data.length === 0) {
        html += `<p style="color:var(--text-secondary); text-align:center; padding:15px;">هیچ نظری برای این آیتم ثبت نشده است.</p>`;
    } else {
        data.data.forEach(c => {
            const stars = c.rating ? '⭐'.repeat(c.rating) : '';
            const userDisplay = c.mobile ? c.mobile.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : 'کاربر';
            html += `
                <div style="background:var(--bg-glass); padding:12px 16px; border-radius:var(--radius-md); margin-bottom:10px; border:1px solid var(--glass-border);">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                        <span style="font-weight:600; color:var(--text-primary);">${escapeHtml(userDisplay)}</span>
                        <span style="font-size:12px; color:var(--text-secondary);">${c.created_at}</span>
                    </div>
                    ${stars ? `<div style="color:var(--accent); font-size:14px;">${stars}</div>` : ''}
                    <p style="color:var(--text-secondary); margin-top:4px; font-size:14px; line-height:1.6;">${escapeHtml(c.comment)}</p>
                </div>
            `;
        });
    }
    
    if (data.totalPages > 1) {
        html += `<div class="pagination-container" style="margin-top:10px; display:flex; gap:5px; justify-content:center; flex-wrap:wrap;">`;
        for (let i = 1; i <= data.totalPages; i++) {
            html += `<button class="pagination-btn ${i === data.page ? 'active' : ''}" data-page="${i}" onclick="loadComments('${itemType}', ${itemId}, ${i})">${i}</button>`;
        }
        html += `</div>`;
    }
    
    container.innerHTML = html;
}

document.addEventListener('click', function(e) {
    const commentBtn = document.getElementById('details-comment-btn');
    if (commentBtn && e.target === commentBtn) {
        const collection = window.currentCollection;
        if (collection && collection.type && collection.id) {
            openCommentModal(collection.type, collection.id);
        } else {
            ToastMobile('error', 'اطلاعات آیتم یافت نشد');
        }
    }
});

// ============================================================
// ===== بقیه توابع (پروفایل، تنظیمات و ...) =====
// ============================================================

async function viewPlaylistDetail(id, name) {
    document.getElementById('playlist-detail-title').innerText = name;
    const tracks = await fetchWithErrorHandling(`get_playlist_tracks.php?id=${id}`);
    if (!tracks) return;
    const container = document.getElementById('playlist-detail-tracks');
    container.innerHTML = '';
    if (!tracks.length) {
        container.innerHTML = '<div style="padding:20px; text-align:center;">خالی است</div>';
        document.getElementById('play-playlist-all').onclick = null;
        window.handleNavigation('page-playlist-detail', null);
        return;
    }
    document.getElementById('play-playlist-all').onclick = () => window.playAllFromList(tracks, name, `user_pl_${id}`);
    tracks.forEach((song, idx) => {
        const row = document.createElement('div');
        row.className = 'track-row';
        const songId = song.id || song.id_music;
        if (songId === window.currentPlayingSongId) row.classList.add('current-playing-song');
        const safeName = escapeHtml(song.name || '');
        const safeArtist = escapeHtml(song.artist || '');
        const safeCover = escapeHtml(song.cover || '');
        const safePath = escapeHtml(song.path || '');
        const isCurrentlyPlaying = (songId === currentPlayingSongId && isPlaying);
        const playBtnText = isCurrentlyPlaying ? '⏸' : '▶';
        row.innerHTML = `
            <div class="track-click-zone" style="cursor:pointer;">
                <img src="${safeCover}">
                <div class="track-meta">
                    <h4>${safeName}</h4>
                    <p>${safeArtist}</p>
                </div>
                <span class="track-duration">${song.duration || '00:00'}</span>
            </div>
            <button class="play-btn-small play-toggle-btn btn-material btn-material-primary btn-material-icon-sm" data-song-id="${songId}" data-url="${safePath}" data-name="${safeName.replace(/'/g, "\\'")}" data-artist="${safeArtist.replace(/'/g, "\\'")}" data-cover="${safeCover}">${playBtnText}</button>
            <button class="action-btn remove-from-playlist-btn btn-material btn-material-outline btn-material-icon-sm" data-playlist="${id}" data-track="${songId}" data-table="${song.source_table || 'music_trak_v2'}" style="color:var(--accent-2);">🗑</button>
        `;
        row.querySelector('.track-click-zone').addEventListener('click', () => {
            window.playDirectTrack?.(song.path, song.name, song.artist, song.cover, 0, song.id);
        });
        const playBtn = row.querySelector('.play-toggle-btn');
        if (playBtn) {
            playBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const songId = parseInt(playBtn.dataset.songId);
                if (songId === currentPlayingSongId && isPlaying) {
                    pauseTrack();
                    updatePlayButtons();
                    return;
                }
                window.playDirectTrack?.(song.path, song.name, song.artist, song.cover, 0, song.id);
            });
        }
        const removeBtn = row.querySelector('.remove-from-playlist-btn');
        removeBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const playlistId = removeBtn.dataset.playlist;
            const trackId = removeBtn.dataset.track;
            const table = removeBtn.dataset.table;
            const confirmed = await Swal.fire({
                title: 'حذف آهنگ',
                text: 'آیا از حذف این آهنگ از پلی‌لیست مطمئن هستید؟',
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: 'بله، حذف کن',
                cancelButtonText: 'انصراف',
                background: 'var(--bg-glass)',
                color: 'var(--text-primary)',
                confirmButtonColor: '#1abc9c'
            });
            if (confirmed.isConfirmed) {
                const formData = new FormData();
                formData.append('playlist_id', playlistId);
                formData.append('track_id', trackId);
                formData.append('track_table', table);
                const csrf = await fetchCSRF();
                formData.append('csrf_token', csrf);
                const res = await fetch('remove_from_playlist.php', {
                    method: 'POST',
                    body: formData,
                    credentials: 'include'
                });
                const result = await res.json();
                if (result.status === 'success') {
                    ToastMobile('success', result.message);
                    viewPlaylistDetail(id, name);
                } else {
                    ToastMobile('error', result.message);
                }
            }
        });
        container.appendChild(row);
    });
    window.handleNavigation('page-playlist-detail', null);
}
window.viewPlaylistDetail = viewPlaylistDetail;

async function fetchCSRF() {
    try {
        const res = await fetch('get_csrf.php', { credentials: 'include', cache: 'no-store' });
        const data = await res.json();
        return data.token || '';
    } catch (e) {
        console.error('خطا در دریافت CSRF:', e);
        return '';
    }
}

// ============================================================
// ===== توابع علاقه‌مندی‌ها =====
// ============================================================

window.renderProfileFavorites = renderProfileFavorites;
window.syncFavoritesFromServer = syncFavoritesFromServer;

async function syncFavoritesFromServer() {
    try {
        const res = await fetch('get_favorites.php', { credentials: 'include' });
        if (!res.ok) {
            // 🟢 اگر سیستم اشتراک غیرفعال است، خطای 403 را نادیده بگیر
            if (res.status === 403 && window.subscriptionSystemEnabled !== false) {
                ToastMobile('warning', 'اشتراک شما به پایان رسیده است.');
                window.handleNavigation('page-buy-subscription', null);
                return;
            }
            return;
        }
        const data = await res.json();
        if (data.status === 'success') {
            window.favoriteTracksData = data.tracks || [];
            window.favoriteAlbumsData = data.albums || [];
            window.favoritePlaylistsData = data.playlists || [];
            window.favoriteArtistsData = data.artists || [];

            if (!window.globalSongs) window.globalSongs = [];
            window.globalSongs.forEach(song => song.isFavorite = false);
            (data.tracks || []).forEach(favTrack => {
                const existing = window.globalSongs.find(s => String(s.id) === String(favTrack.id));
                if (existing) {
                    existing.isFavorite = true;
                    existing.name = favTrack.name || existing.name;
                    existing.artist = favTrack.artist || existing.artist;
                    existing.cover = favTrack.cover || existing.cover;
                    existing.path = favTrack.path || existing.path;
                    existing.source_table = favTrack.source_table || existing.source_table || 'music_trak_v2';
                } else {
                    window.globalSongs.push({
                        id: favTrack.id,
                        name: favTrack.name || 'بی‌نام',
                        artist: favTrack.artist || 'خواننده ناشناس',
                        cover: favTrack.cover || '',
                        path: favTrack.path || '',
                        duration: favTrack.duration || '00:00',
                        source_table: favTrack.source_table || 'music_trak_v2',
                        isFavorite: true
                    });
                }
            });

            if (!window.globalAlbums) window.globalAlbums = [];
            window.globalAlbums.forEach(album => album.isFavorite = false);
            (data.albums || []).forEach(favAlbum => {
                const existing = window.globalAlbums.find(a => String(a.id) === String(favAlbum.id));
                if (existing) {
                    existing.isFavorite = true;
                } else {
                    window.globalAlbums.push({
                        id: favAlbum.id,
                        title: favAlbum.title,
                        img: favAlbum.img,
                        type: 'album',
                        isFavorite: true
                    });
                }
            });

            if (!window.globalPlaylists) window.globalPlaylists = [];
            window.globalPlaylists.forEach(pl => pl.isFavorite = false);
            (data.playlists || []).forEach(favPl => {
                const existing = window.globalPlaylists.find(p => String(p.id) === String(favPl.id));
                if (existing) {
                    existing.isFavorite = true;
                } else {
                    window.globalPlaylists.push({
                        id: favPl.id,
                        title: favPl.title,
                        img: favPl.img,
                        type: 'playlist',
                        isFavorite: true
                    });
                }
            });

            if (!window.globalArtists) window.globalArtists = [];
            window.globalArtists.forEach(artist => artist.isFavorite = false);
            (data.artists || []).forEach(favArtist => {
                const existing = window.globalArtists.find(a => String(a.id) === String(favArtist.id));
                if (existing) {
                    existing.isFavorite = true;
                } else {
                    window.globalArtists.push({
                        id: favArtist.id,
                        title: favArtist.title,
                        img: favArtist.img,
                        type: 'artist',
                        isFavorite: true
                    });
                }
            });

            renderProfileFavorites();
            updateAllFavoriteButtons();
        }
    } catch (error) {
        console.error('Error syncing favorites:', error);
    }
}

function renderProfileFavorites() {
    const favTracksAll = window.favoriteTracksData || [];
    const favAlbumsAll = window.favoriteAlbumsData || [];
    const favPlaylistsAll = window.favoritePlaylistsData || [];
    const favArtistsAll = window.favoriteArtistsData || [];

    const tracksContainer = document.getElementById('favorites-tracks-list');
    if (tracksContainer) {
        const totalTracksPages = Math.ceil(favTracksAll.length / ITEMS_PER_PAGE);
        if (favTracksPage > totalTracksPages) favTracksPage = 1;
        const startTracks = (favTracksPage - 1) * ITEMS_PER_PAGE;
        const favTracks = favTracksAll.slice(startTracks, startTracks + ITEMS_PER_PAGE);
        tracksContainer.innerHTML = '';
        if (favTracks.length === 0) {
            tracksContainer.innerHTML = '<div style="color: var(--text-secondary); text-align: center; padding: 20px;">هیچ آهنگی به علاقه‌مندی‌ها اضافه نشده است.</div>';
        } else {
            favTracks.forEach(song => {
                const row = document.createElement('div');
                row.className = 'fav-item-row';
                row.style.cursor = 'pointer';
                row.innerHTML = `<img src="${escapeHtml(song.cover || '')}"><div class="fav-item-info"><h4>${escapeHtml(song.name)}</h4><p>${escapeHtml(song.artist)}</p></div><button class="remove-fav-btn btn-material btn-material-outline btn-material-icon-sm" data-id="${song.id}" data-type="track">🗑</button>`;
                row.addEventListener('click', (e) => { if (e.target.classList.contains('remove-fav-btn')) return; window.playDirectTrack?.(song.path, song.name, song.artist, song.cover, 0, song.id); });
                row.querySelector('.remove-fav-btn').addEventListener('click', async (e) => { e.stopPropagation(); await window.toggleFavorite(song.id, e, 'track', song.source_table || 'music_trak_v2'); });
                tracksContainer.appendChild(row);
            });
        }
        renderPagination('fav-tracks-pagination', favTracksPage, totalTracksPages, (newPage) => { favTracksPage = newPage; renderProfileFavorites(); });
    }

    const albumsContainer = document.getElementById('favorites-albums-list');
    if (albumsContainer) {
        const totalAlbumsPages = Math.ceil(favAlbumsAll.length / ITEMS_PER_PAGE);
        if (favAlbumsPage > totalAlbumsPages) favAlbumsPage = 1;
        const startAlbums = (favAlbumsPage - 1) * ITEMS_PER_PAGE;
        const favAlbums = favAlbumsAll.slice(startAlbums, startAlbums + ITEMS_PER_PAGE);
        albumsContainer.innerHTML = '';
        if (favAlbums.length === 0) {
            albumsContainer.innerHTML = '<div style="color: var(--text-secondary); text-align: center; padding: 20px;">هیچ آلبومی به علاقه‌مندی‌ها اضافه نشده است.</div>';
        } else {
            favAlbums.forEach(album => {
                const row = document.createElement('div');
                row.className = 'fav-item-row';
                row.style.cursor = 'pointer';
                row.innerHTML = `<img src="${escapeHtml(album.img || '')}"><div class="fav-item-info"><h4>${escapeHtml(album.title)}</h4><p>آلبوم</p></div><button class="remove-fav-btn btn-material btn-material-outline btn-material-icon-sm" data-id="${album.id}" data-type="album">🗑</button>`;
                row.addEventListener('click', (e) => { if (e.target.classList.contains('remove-fav-btn')) return; window.openDetails?.({ id: album.id, title: album.title, img: album.img, type: 'album' }); });
                row.querySelector('.remove-fav-btn').addEventListener('click', async (e) => { e.stopPropagation(); await window.toggleFavorite(album.id, e, 'album'); });
                albumsContainer.appendChild(row);
            });
        }
        renderPagination('fav-albums-pagination', favAlbumsPage, totalAlbumsPages, (newPage) => { favAlbumsPage = newPage; renderProfileFavorites(); });
    }

    const playlistsContainer = document.getElementById('favorites-playlists-list');
    if (playlistsContainer) {
        const totalPlaylistsPages = Math.ceil(favPlaylistsAll.length / ITEMS_PER_PAGE);
        if (favPlaylistsPage > totalPlaylistsPages) favPlaylistsPage = 1;
        const startPlaylists = (favPlaylistsPage - 1) * ITEMS_PER_PAGE;
        const favPlaylists = favPlaylistsAll.slice(startPlaylists, startPlaylists + ITEMS_PER_PAGE);
        playlistsContainer.innerHTML = '';
        if (favPlaylists.length === 0) {
            playlistsContainer.innerHTML = '<div style="color: var(--text-secondary); text-align: center; padding: 20px;">هیچ پلی‌لیستی به علاقه‌مندی‌ها اضافه نشده است.</div>';
        } else {
            favPlaylists.forEach(playlist => {
                const row = document.createElement('div');
                row.className = 'fav-item-row';
                row.style.cursor = 'pointer';
                row.innerHTML = `<img src="${escapeHtml(playlist.img || '')}"><div class="fav-item-info"><h4>${escapeHtml(playlist.title)}</h4><p>پلی‌لیست</p></div><button class="remove-fav-btn btn-material btn-material-outline btn-material-icon-sm" data-id="${playlist.id}" data-type="playlist">🗑</button>`;
                row.addEventListener('click', (e) => { if (e.target.classList.contains('remove-fav-btn')) return; window.openDetails?.({ id: playlist.id, title: playlist.title, img: playlist.img, type: 'playlist' }); });
                row.querySelector('.remove-fav-btn').addEventListener('click', async (e) => { e.stopPropagation(); await window.toggleFavorite(playlist.id, e, 'playlist'); });
                playlistsContainer.appendChild(row);
            });
        }
        renderPagination('fav-playlists-pagination', favPlaylistsPage, totalPlaylistsPages, (newPage) => { favPlaylistsPage = newPage; renderProfileFavorites(); });
    }

    const artistsContainer = document.getElementById('favorites-artists-list');
    if (artistsContainer) {
        const totalArtistsPages = Math.ceil(favArtistsAll.length / ITEMS_PER_PAGE);
        if (favArtistsPage > totalArtistsPages) favArtistsPage = 1;
        const startArtists = (favArtistsPage - 1) * ITEMS_PER_PAGE;
        const favArtists = favArtistsAll.slice(startArtists, startArtists + ITEMS_PER_PAGE);
        artistsContainer.innerHTML = '';
        if (favArtists.length === 0) {
            artistsContainer.innerHTML = '<div style="color: var(--text-secondary); text-align: center; padding: 20px;">هیچ هنرمندی به علاقه‌مندی‌ها اضافه نشده است.</div>';
        } else {
            favArtists.forEach(artist => {
                const row = document.createElement('div');
                row.className = 'fav-item-row';
                row.style.cursor = 'pointer';
                row.innerHTML = `<img src="${escapeHtml(artist.img || '')}"><div class="fav-item-info"><h4>${escapeHtml(artist.title)}</h4><p>هنرمند</p></div><button class="remove-fav-btn btn-material btn-material-outline btn-material-icon-sm" data-id="${artist.id}" data-type="artist">🗑</button>`;
                row.addEventListener('click', (e) => { if (e.target.classList.contains('remove-fav-btn')) return; window.openDetails?.({ id: artist.id, title: artist.title, img: artist.img, type: 'artist' }); });
                row.querySelector('.remove-fav-btn').addEventListener('click', async (e) => { e.stopPropagation(); await window.toggleFavorite(artist.id, e, 'artist'); });
                artistsContainer.appendChild(row);
            });
        }
        renderPagination('fav-artists-pagination', favArtistsPage, totalArtistsPages, (newPage) => { favArtistsPage = newPage; renderProfileFavorites(); });
    }
}

function renderPagination(containerId, currentPage, totalPages, onPageChange) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (totalPages <= 1) { container.innerHTML = ''; return; }
    container.innerHTML = '';
    for (let i = 1; i <= totalPages; i++) {
        const btn = document.createElement('button');
        btn.textContent = i;
        btn.className = 'pagination-btn';
        if (i === currentPage) btn.classList.add('active');
        btn.addEventListener('click', () => onPageChange(i));
        container.appendChild(btn);
    }
}

let favTracksPage = 1, favAlbumsPage = 1, favPlaylistsPage = 1, favArtistsPage = 1;
const ITEMS_PER_PAGE = 10;
let sleepTimeout = null;
window.prevPageId = 'page-home';
window.prevPageNumber = 1;

// ============================================================
// ===== درخواست انتشار پلی‌لیست =====
// ============================================================
window.requestPlaylistPublish = async function(playlistId, currentCover) {
    const { value: coverUrl } = await Swal.fire({
        title: '📤 درخواست انتشار پلی‌لیست',
        html: `
            <div style="text-align:right;">
                <p style="color:var(--text-secondary); margin-bottom:10px;">برای انتشار پلی‌لیست خود، یک عکس کاور انتخاب کنید (آدرس URL).</p>
                <label style="display:block; margin-bottom:6px;">آدرس عکس کاور:</label>
                <input id="swal-cover-url" class="swal2-input" value="${currentCover || ''}" placeholder="https://example.com/cover.jpg">
                <small style="color:var(--text-secondary);">در صورت خالی ماندن، عکس فعلی استفاده می‌شود.</small>
            </div>
        `,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: 'ارسال درخواست',
        cancelButtonText: 'انصراف',
        preConfirm: () => {
            const url = document.getElementById('swal-cover-url').value.trim();
            if (url && !url.match(/^https?:\/\/.+/)) {
                Swal.showValidationMessage('آدرس URL نامعتبر است');
                return false;
            }
            return url;
        }
    });

    if (coverUrl !== undefined) {
        const formData = new FormData();
        formData.append('playlist_id', playlistId);
        if (coverUrl) formData.append('cover_url', coverUrl);
        const csrf = await fetchCSRF();
        formData.append('csrf_token', csrf);

        Swal.fire({ title: 'در حال ارسال...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

        try {
            const res = await fetch('submit_playlist.php', {
                method: 'POST',
                body: formData,
                credentials: 'include'
            });
            const result = await res.json();
            Swal.close();

            if (result.status === 'success') {
                Swal.fire({ icon: 'success', title: 'موفق', text: result.message });
                // به‌روزرسانی لیست پلی‌لیست‌ها
                if (typeof loadUserPlaylists === 'function') loadUserPlaylists();
            } else {
                Swal.fire({ icon: 'error', title: 'خطا', text: result.message });
            }
        } catch (e) {
            Swal.close();
            Swal.fire({ icon: 'error', title: 'خطا', text: 'مشکل در ارتباط با سرور' });
        }
    }
};

// ============================================================
// ===== رویدادهای DOM و مقداردهی اولیه =====
// ============================================================

document.addEventListener("DOMContentLoaded", () => {
    const mini = document.getElementById('mini-player');
    if (mini) mini.classList.remove('show');
    if (mini) {
        mini.addEventListener('click', () => {
            updateQueueUI();
            openPlayerScreen();
        });
    }
    
    document.getElementById('mini-play-btn')?.addEventListener('click', function(e) {
        e.stopPropagation();
        if (isPlaying) {
            pauseTrack();
            this.textContent = '▶';
        } else {
            if (currentPlaylistContext.length > 0 && currentTrackIndex >= 0) {
                playTrack();
                this.textContent = '⏸';
            } else {
                ToastMobile('info', 'هیچ آهنگی در صف نیست');
            }
        }
    });

    document.getElementById('mini-prev-btn')?.addEventListener('click', function(e) {
        e.stopPropagation();
        playPrevTrack();
    });

    document.getElementById('mini-next-btn')?.addEventListener('click', function(e) {
        e.stopPropagation();
        playNextTrack();
    });

    const playBtn = document.getElementById('play-btn');
    if (playBtn) {
        playBtn.addEventListener('click', () => {
            if (isPlaying) pauseTrack();
            else if (currentPlaylistContext.length > 0 && currentTrackIndex >= 0) playTrack();
            else ToastMobile('info', 'هیچ آهنگی در صف نیست');
        });
    }
    
    document.getElementById('player-fav-btn')?.addEventListener('click', function() {
        if (!currentPlaylistContext.length || currentTrackIndex < 0) {
            ToastMobile('info', 'هیچ آهنگی در حال پخش نیست');
            return;
        }
        const currentTrack = currentPlaylistContext[currentTrackIndex];
        if (currentTrack) {
            window.toggleFavorite(currentTrack.id, null, 'track', currentTrack.source_table || 'music_trak_v2');
        }
    });

    document.getElementById('player-download-btn')?.addEventListener('click', function() {
        if (!currentPlaylistContext.length || currentTrackIndex < 0) {
            ToastMobile('info', 'هیچ آهنگی در حال پخش نیست');
            return;
        }
        const currentTrack = currentPlaylistContext[currentTrackIndex];
        if (currentTrack) {
            window.downloadTrack(currentTrack, null);
        }
    });
    
    const closePlayer = document.getElementById('close-player');
    if (closePlayer) {
        closePlayer.addEventListener('click', () => {
            closePlayerScreen();
            if (!isPlaying && currentPlaylistContext.length === 0) {
                const miniPlayer = document.getElementById('mini-player');
                if (miniPlayer) miniPlayer.classList.remove('show');
            }
        });
    }
    document.getElementById('next-btn')?.addEventListener('click', playNextTrack);
    document.getElementById('prev-btn')?.addEventListener('click', playPrevTrack);
    const seekBar = document.getElementById('seek-bar');
    if (seekBar) {
        seekBar.addEventListener('input', () => {
            if (audio && audio.duration) {
                const value = parseFloat(seekBar.value);
                audio.currentTime = (value / 100) * audio.duration;
            }
        });
    }
    if (audio) {
        audio.addEventListener('timeupdate', () => {
            if (audio.duration && !isNaN(audio.duration)) {
                const progress = (audio.currentTime / audio.duration) * 100;
                if (seekBar) seekBar.value = progress;
                const fmt = formatTime(audio.currentTime);
                document.getElementById('current-time').textContent = fmt;
                document.getElementById('mini-timer').textContent = fmt;
                document.getElementById('duration-time').textContent = formatTime(audio.duration);
                if ('mediaSession' in navigator && !audio.paused) {
                    navigator.mediaSession.setPositionState({
                        duration: audio.duration,
                        position: audio.currentTime,
                        playbackRate: audio.playbackRate
                    });
                }
                if (!saveTimeout) {
                    saveTimeout = setTimeout(() => {
                        savePlayerState();
                        saveTimeout = null;
                    }, 5000);
                }
            }
        });
        audio.addEventListener('ended', playNextTrack);
        
     audio.addEventListener('error', async (e) => {
    console.error("Audio error:", e);
    
    // 🟢 اگر سیستم اشتراک غیرفعال است، فقط به آهنگ بعدی برو
    if (window.subscriptionSystemEnabled === false) {
        ToastMobile('error', 'خطا در پخش - رد شدن به آهنگ بعدی');
        playNextTrack();
        return;
    }

    const status = await checkUserStatus();
    if (!status.loggedIn) {
        return;
    }
    if (!status.subscribed) {
        ToastMobile('warning', 'اشتراک شما به پایان رسیده است.');
        window.handleNavigation('page-buy-subscription', null);
        return;
    }
    ToastMobile('error', 'خطا در پخش - رد شدن به آهنگ بعدی');
    playNextTrack();
});
    }
    document.getElementById('open-queue-btn')?.addEventListener('click', () => {
        document.getElementById('queue-panel')?.classList.add('active');
    });
    document.getElementById('close-queue-btn')?.addEventListener('click', () => {
        document.getElementById('queue-panel')?.classList.remove('active');
    });
    document.getElementById('clear-queue-btn')?.addEventListener('click', window.clearQueue);

   window.addToPlaylist = async (song, event) => {
    if (event) event.stopPropagation();
    const res = await fetch('get_user_playlists.php', { credentials: 'include' });
    if (!res.ok) {
        // 🟢 اگر سیستم اشتراک غیرفعال است، خطای 403 را نادیده بگیر
        if (res.status === 403 && window.subscriptionSystemEnabled !== false) {
            ToastMobile('warning', 'اشتراک شما به پایان رسیده است.');
            window.handleNavigation('page-buy-subscription', null);
            return;
        }
    }
        const playlists = await res.json();
        if (playlists.length === 0) {
            ToastMobile('info', 'اول پلی‌لیست بسازید');
            return;
        }
        const opts = {};
        playlists.forEach(p => { opts[p.id] = p.name; });
        const { value: selected } = await Swal.fire({
            title: 'انتخاب پلی‌لیست',
            input: 'select',
            inputOptions: opts,
            background: 'var(--bg-glass)',
            color: 'var(--text-primary)'
        });
        if (selected) {
            const result = await MusicAPI.addToPlaylist(selected, song.id, song.source_table || 'music_trak_v2');
            ToastMobile('success', result.message);
        }
    };

    window.createPlaylist = async (name) => {
        return await MusicAPI.createPlaylist(name);
    };
    window.deletePlaylist = async (id) => {
        return await MusicAPI.deletePlaylist(id);
    };
    window.removeFromPlaylist = async (playlistId, trackId) => {
        return await MusicAPI.removeFromPlaylist(playlistId, trackId);
    };
    window.changePassword = async (newPassword) => {
        return await MusicAPI.changePassword(newPassword);
    };

    setTimeout(async () => {
        const container = document.getElementById('mobile-container');
        const isPublic = container && container.classList.contains('hide-nav');

        if (isPublic) {
            console.log('🔴 Public page – clearing player');
            clearPlayerState();
            clearQueue();
            initAppEngine();
            return;
        }

        const restored = await restorePlayerState();
        if (!restored) {
            initAppEngine();
        } else {
            try {
                const data = await MusicAPI.fetchInitialData();
                songs = data.songs || [];
                playlistsData = data.playlists || [];
                albumsData = data.albums || [];
                artistsData = data.artists || [];
                window.globalSongs = songs;
                window.globalPlaylists = playlistsData;
                window.globalAlbums = albumsData;
                window.globalArtists = artistsData;
                await syncFavoritesFromServer();
                const homePage = document.getElementById('page-home');
                if (homePage && homePage.classList.contains('active')) {
                    renderHomePage();
                    updateAllFavoriteButtons();
                    updatePlayButtons();
                }
                updateQueueUI();
                if (currentPlaylistContext.length > 0) {
                    const mini = document.getElementById('mini-player');
                    if (mini) mini.classList.add('show');
                }
            } catch (error) {
                console.error("Error loading data after restore:", error);
            }
        }
    }, 600);
    
    // ===== جستجوی زنده در بخش کاوش =====
    const exploreSearchInput = document.getElementById('explore-search-input');
    const exploreItemsContainer = document.getElementById('explore-items');

    if (exploreSearchInput && exploreItemsContainer) {
        exploreSearchInput.addEventListener('input', function() {
            const searchTerm = this.value.trim().toLowerCase();
            const chips = exploreItemsContainer.querySelectorAll('.filter-item-chip');
            
            let visibleCount = 0;
            chips.forEach(chip => {
                const text = chip.textContent.trim().toLowerCase();
                if (searchTerm === '' || text.includes(searchTerm)) {
                    chip.style.display = '';
                    visibleCount++;
                } else {
                    chip.style.display = 'none';
                }
            });
            
            // اگر چیزی پیدا نشد، پیام نمایش بده
            let noResultMsg = exploreItemsContainer.querySelector('.no-search-result');
            if (visibleCount === 0 && searchTerm !== '') {
                if (!noResultMsg) {
                    noResultMsg = document.createElement('div');
                    noResultMsg.className = 'no-search-result';
                    noResultMsg.style.cssText = 'color: var(--text-secondary); text-align: center; padding: 20px; width: 100%;';
                    noResultMsg.textContent = 'نتیجه‌ای یافت نشد';
                    exploreItemsContainer.appendChild(noResultMsg);
                }
                noResultMsg.style.display = '';
            } else {
                if (noResultMsg) {
                    noResultMsg.style.display = 'none';
                }
            }
        });
    }
});

export default {
    updatePlayButtons,
    createTrackRowHTML,
    playTrack,
    pauseTrack,
    playNextTrack,
    playPrevTrack,
    playAllFromList,
    playDirectTrack,
    toggleFavorite,
    addToQueue,
    clearQueue,
    openDetails,
    syncPlayingVisuals
};