const express = require('express')
const pino = require('pino')
const fs = require('fs')
const os = require('os')
const path = require('path')

const app = express()
app.use(express.urlencoded({ extended: false }))
const PASS = process.env.PASS

const page = (msg = '') => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<body style="font-family:sans-serif;max-width:420px;margin:40px auto;padding:0 16px">
<h2>Pair code</h2><p>${msg}</p>
<form method=post action=/code>
<input name=number placeholder="923001234567" style="width:100%;padding:10px;margin:6px 0"><br>
<input name=pass type=password placeholder="Password" style="width:100%;padding:10px;margin:6px 0"><br>
<button style="padding:10px 20px">Get code</button></form></body>`

async function pair(number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-'))
  const b = await import('@whiskeysockets/baileys')
  const make = b.default?.default || b.default || b.makeWASocket
  let resolveCode
  const codeP = new Promise((r) => (resolveCode = r))
  let asked = false
  let finished = false

  const connect = async () => {
    const { state, saveCreds } = await b.useMultiFileAuthState(dir)
    const { version } = await b.fetchLatestBaileysVersion()
    const sock = make({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      browser: b.Browsers.ubuntu('Chrome'),
    })
    sock.ev.on('creds.update', saveCreds)

    if (!state.creds.registered && !asked) {
      asked = true
      await new Promise((res) => {
        let done = false
        const finish = () => { if (!done) { done = true; res() } }
        const to = setTimeout(finish, 60000)
        sock.ev.on('connection.update', ({ connection }) => {
          if (connection === 'open') { clearTimeout(to); finish() }
        })
      })
      try {
        resolveCode(await sock.requestPairingCode(number))
      } catch (e) {
        resolveCode('ERROR: ' + e.message)
      }
    }

    sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
      if (connection === 'open' && !finished) {
        finished = true
        await new Promise((r) => setTimeout(r, 3000))
        try {
          const creds = fs.readFileSync(path.join(dir, 'creds.json'), 'utf8')
          const me = sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net'
          await sock.sendMessage(me, { text: 'SESSION:' + Buffer.from(creds).toString('base64') })
        } catch (e) {
          console.error(e)
        }
        setTimeout(() => {
          try { sock.end() } catch {}
          fs.rmSync(dir, { recursive: true, force: true })
        }, 5000)
      } else if (connection === 'close' && !finished) {
        const c = lastDisconnect?.error?.output?.statusCode
        if (c !== b.DisconnectReason.loggedOut) connect()
      }
    })
  }

  await connect()
  setTimeout(() => { if (!finished) fs.rmSync(dir, { recursive: true, force: true }) }, 5 * 60 * 1000)
  // FIX: agar WhatsApp 90s mein code na de to page latka na rahe — error dikhao
    return Promise.race([codeP, new Promise((r) => setTimeout(() => r('ERROR: Timeout — WhatsApp se connection/code nahi mila. Dobara try karo.'), 90000))])
}

app.get('/', (req, res) => res.send(page()))

app.post('/code', async (req, res) => {
  if (!PASS || req.body.pass !== PASS) return res.status(403).send(page('Wrong password'))
  const number = (req.body.number || '').replace(/\D/g, '')
  if (number.length < 8) return res.send(page('Invalid number'))
  try {
    const code = await pair(number)
    res.send(page(`<b style="font-size:28px">${code}</b><br>WhatsApp → Linked devices → Link with phone number`))
  } catch (e) {
    res.send(page('Error: ' + e.message))
  }
})

app.listen(process.env.PORT || 3000)
