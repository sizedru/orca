const state = document.querySelector('#state')
const error = document.querySelector('#error')

async function renderStatus() {
  const { status } = await chrome.storage.local.get('status')
  state.textContent = status?.fetchedAt
    ? `Last saved: ${new Date(status.fetchedAt).toLocaleString()}`
    : 'Waiting for the first quota capture.'
  error.textContent = status?.error ?? ''
}

document.querySelector('#capture').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'capture-now' })
  state.textContent = 'Capture requested.'
  window.setTimeout(() => void renderStatus(), 1500)
})

void renderStatus()
