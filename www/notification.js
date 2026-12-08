// notification.js - دریافت و ذخیره توکن FCM

function getNotifyToken() {
    const params = new URLSearchParams(window.location.search);
    return params.get('_notifyToken');
}

function saveTokenToServer(token) {
    fetch('/save_token.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'token=' + encodeURIComponent(token)
    })
    .then(res => res.json())
    .then(data => {
        if (data.status === 'success') {
            console.log('✅ Token saved successfully');
        } else {
            console.warn('⚠️ Token not saved:', data.message);
        }
    })
    .catch(err => console.error('❌ Error saving token:', err));
}

// اجرا هنگام بارگذاری صفحه
document.addEventListener('DOMContentLoaded', function() {
    const token = getNotifyToken();
    if (token) {
        saveTokenToServer(token);
    }
});