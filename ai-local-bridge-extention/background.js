chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'BRIDGE_REQUEST') {
    const method = request.method || 'POST';
    const url = request.path
      ? `http://127.0.0.1:3333${request.path}`
      : 'http://127.0.0.1:3333';

    const options = {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer lokal-bridge-token-aman'
      }
    };

    if (method === 'POST') {
      options.body = JSON.stringify(request.payload || {});
    }

    fetch(url, options)
      .then(async (res) => {
        const data = await res.json();
        sendResponse({ ok: res.ok, data });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err.message });
      });

    return true;
  }
});