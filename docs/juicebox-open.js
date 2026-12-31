// Download page companion. Serve with juicebox.png (resources/icon-512.png)
// in Unreleased-Glass-Releases/docs and load with <script defer src="juicebox-open.js"></script>.
(() => {
  if (window.top !== window) return
  const match = /^#play\/([1-9]\d{0,15})$/.exec(location.hash)
  if (!match || !Number.isSafeInteger(Number(match[1]))) return
  const hero = document.querySelector('.hero')
  if (!hero) return
  document.title = 'Open in Juicebox'
  const heading = hero.querySelector('h1')
  const description = hero.querySelector('.subtitle')
  heading.textContent = 'Juicebox'
  if (!/Windows NT/i.test(navigator.userAgent)) {
    description.textContent = 'Open this link on a Windows PC to play the shared track.'
    return
  }

  // A browser cannot reliably detect installation. Keep both choices visible
  // if it blocks automatic launch, the app is missing or the user cancels.
  const logo = document.createElement('img')
  logo.src = 'juicebox.png'
  logo.width = logo.height = 88
  logo.alt = ''
  hero.querySelector('.badge').replaceWith(logo)
  description.textContent = 'Allow your browser to open the app to play this track.'
  const link = document.createElement('a')
  link.className = 'primary-cta'
  link.href = 'juicebox-glass://play/' + match[1]
  link.textContent = 'Open in Juicebox'
  const fallback = document.createElement('button')
  fallback.type = 'button'
  fallback.className = 'primary-cta'
  fallback.textContent = 'Get Juicebox'
  const actions = document.createElement('div')
  actions.className = 'downloads'
  actions.append(link, fallback)
  const downloads = document.createElement('div')
  downloads.hidden = true
  while (description.nextSibling) downloads.append(description.nextSibling)
  hero.append(actions, downloads)
  fallback.setAttribute('aria-expanded', 'false')
  fallback.addEventListener('click', () => {
    fallback.setAttribute('aria-expanded', 'true')
    downloads.hidden = false
    downloads.querySelector('#primary-btn').focus()
  })
  // Some browsers show a full error document for unknown protocols.
  // Keep the download action in the top page when that happens.
  const launch = document.createElement('iframe')
  launch.hidden = true
  launch.name = 'juicebox-launch'
  launch.title = 'Open Juicebox'
  link.target = launch.name
  launch.src = link.href
  hero.append(launch)
})()
