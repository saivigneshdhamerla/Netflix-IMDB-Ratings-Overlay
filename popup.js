document.addEventListener('DOMContentLoaded', () => {
  const apikeyInput = document.getElementById('apikey');
  const saveBtn = document.getElementById('save');
  const status = document.getElementById('status');

  // Load saved key
  chrome.storage.local.get(['omdbKey'], (result) => {
    if (result && result.omdbKey) apikeyInput.value = result.omdbKey;
  });

  saveBtn.addEventListener('click', () => {
    const key = (apikeyInput.value || '').trim();
    if (!key) {
      status.textContent = 'Please enter a key.';
      return;
    }
    chrome.storage.local.set({ omdbKey: key }, () => {
      status.textContent = 'Saved!';
      setTimeout(() => (status.textContent = ''), 1500);
    });
  });
});
