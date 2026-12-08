// capacitor-bridge.js - پلیر نیتیو + دکمه بک + پس‌زمینه
const SERVER = 'https://bi-kalam.ir';
let nativeAudioReady = false;
let currentAssetId = null;
let backPressTime = 0;

// ===== 1. پلیر نیتیو =====
async function initNativeAudio() {
    if (typeof CapacitorNativeAudio === 'undefined') {
        console.warn('⚠️ NativeAudio not available');
        return false;
    }
    try {
        await CapacitorNativeAudio.configure({
            background: true,
            showNotification: true,
            backgroundPlayback: true,
            seekBackwardSeconds: 10,
            seekForwardSeconds: 10
        });
        nativeAudioReady = true;
        console.log('✅ NativeAudio initialized');
        return true;
    } catch (e) {
        console.error('❌ NativeAudio init failed:', e);
        return false;
    }
}

async function nativeLoadTrack(track) {
    if (!nativeAudioReady) await initNativeAudio();
    if (!track || !track.path) return;
    const assetId = 'track_' + (track.id || Date.now());
    if (currentAssetId) {
        try { await CapacitorNativeAudio.stop({ assetId: currentAssetId }); } catch(e) {}
        try { await CapacitorNativeAudio.unload({ assetId: currentAssetId }); } catch(e) {}
    }
    currentAssetId = assetId;
    const safeUrl = track.path.startsWith('http') ? track.path : SERVER + '/' + track.path;
    try {
        await CapacitorNativeAudio.preload({
            assetId: assetId,
            assetPath: safeUrl,
            isUrl: true,
            volume: 1.0,
            notificationMetadata: {
                title: track.name || 'در حال پخش',
                artist: track.artist || 'موزیک پلیر',
                album: 'بی‌کلام',
                artworkUrl: track.cover || ''
            }
        });
        console.log('✅ Track loaded:', track.name);
    } catch (e) {
        console.error('❌ Load failed:', e);
    }
}

async function nativePlay() {
    if (!currentAssetId) return;
    try { await CapacitorNativeAudio.play({ assetId: currentAssetId }); } catch(e) {}
}

async function nativePause() {
    if (!currentAssetId) return;
    try { await CapacitorNativeAudio.pause({ assetId: currentAssetId }); } catch(e) {}
}

async function nativeStop() {
    if (!currentAssetId) return;
    try { await CapacitorNativeAudio.stop({ assetId: currentAssetId }); } catch(e) {}
    try { await CapacitorNativeAudio.unload({ assetId: currentAssetId }); } catch(e) {}
    currentAssetId = null;
}

// ===== 2. دکمه بک Android =====
function initBackButton() {
    if (typeof Capacitor === 'undefined' || !Capacitor.Plugins || !Capacitor.Plugins.App) {
        console.warn('⚠️ App plugin not available');
        return;
    }
    Capacitor.Plugins.App.addListener('backButton', ({ canGoBack }) => {
        const now = Date.now();
        if (now - backPressTime < 2000) {
            Capacitor.Plugins.App.exitApp();
            return;
        }
        backPressTime = now;
        const activePage = document.querySelector('.app-page.active');
        if (!activePage) {
            Capacitor.Plugins.App.exitApp();
            return;
        }
        const pageId = activePage.id;
        if (pageId === 'page-home') {
            if (typeof ToastMobile === 'function') {
                ToastMobile('info', 'برای خروج دوباره دکمه بازگشت را بزنید');
            }
            setTimeout(() => { backPressTime = 0; }, 2000);
            return;
        }
        if (typeof window.handleNavigation === 'function') {
            window.handleNavigation('page-home', null);
        }
    });
    console.log('✅ Back button initialized');
}

// ===== 3. Status Bar و Splash Screen =====
async function initStatusBar() {
    if (typeof Capacitor === 'undefined' || !Capacitor.Plugins || !Capacitor.Plugins.StatusBar) return;
    try {
        await Capacitor.Plugins.StatusBar.setStyle({ style: 'dark' });
        await Capacitor.Plugins.StatusBar.setBackgroundColor({ color: '#0a1628' });
    } catch(e) {}
}

async function hideSplash() {
    if (typeof Capacitor === 'undefined' || !Capacitor.Plugins || !Capacitor.Plugins.SplashScreen) return;
    try {
        setTimeout(() => { Capacitor.Plugins.SplashScreen.hide(); }, 1500);
    } catch(e) {}
}

// ===== راه‌اندازی =====
document.addEventListener('DOMContentLoaded', async () => {
    await initNativeAudio();
    initBackButton();
    await initStatusBar();
    await hideSplash();
    console.log('🚀 Capacitor bridge ready');
});

window.nativeLoadTrack = nativeLoadTrack;
window.nativePlay = nativePlay;
window.nativePause = nativePause;
window.nativeStop = nativeStop;
window.nativeAudioReady = () => nativeAudioReady;
