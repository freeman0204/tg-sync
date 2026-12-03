"use strict";
// Скрытие паролей, ключей, токенов и номеров карт до того, как текст попадёт в папку для Claude.
// redact(text) → { text, found: ["пароль", ...] }. Оригинал сохраняет вызывающий код (локально, вне папки Claude).

const tag = (label) => `[🔒 скрыто: ${label}]`;

// --- известные форматы ключей (срабатывают в любом месте текста) ---
const PATTERNS = [
  { label: "приватный ключ", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g },
  { label: "токен бота Telegram", re: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/g },
  { label: "API-ключ OpenAI/Anthropic", re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { label: "ключ Stripe", re: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { label: "ключ Stripe", re: /\bwhsec_[A-Za-z0-9]{16,}\b/g },
  { label: "ключ WooCommerce", re: /\b(?:ck|cs)_[a-f0-9]{40}\b/g },
  { label: "токен Shopify", re: /\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g },
  { label: "токен GitHub", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g },
  { label: "токен Slack", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { label: "ключ AWS", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { label: "ключ Google", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { label: "токен Google", re: /\bya29\.[0-9A-Za-z_-]{20,}\b/g },
  { label: "ключ SendGrid", re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g },
  { label: "ключ Mailchimp", re: /\b[a-f0-9]{32}-us\d{1,2}\b/g },
  { label: "токен", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g }, // JWT
  { label: "токен", re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g },
];

// --- слова-подсказки ---
const PW_WORDS = "парол[ьяеюи]\\w*|пасс?|pass(?:word|wd)?|pwd|пин(?:-?код)?|pin(?:\\s*code)?|cvv|cvc|код\\s+доступа|app(?:lication)?\\s+password|пароль\\s+приложения";
const KEY_WORDS = "api[\\s_-]?key|apikey|api[\\s_-]?secret|secret(?:[\\s_-]?key)?|client[\\s_-]?secret|access[\\s_-]?token|auth[\\s_-]?token|refresh[\\s_-]?token|token|токен|ключ(?:\\s+api|\\s+доступа)?|секрет\\w*|consumer[\\s_-]?(?:key|secret)|license[\\s_-]?key|лицензи\\w*\\s+ключ";
const ACCESS_WORDS = /(доступ|админк|admin|wp-admin|логин|login|username|юзер|user|ftp|sftp|ssh|хостинг|hosting|cpanel|панел|сервер|server|database|база|бд|db|почт|email|e-mail|mail)/i;

// значение после «пароль:» похоже на пароль, а не на обычное слово
function looksSecret(tok, strict) {
  if (!tok || tok.length < 4 || tok.length > 128) return false;
  if (/^[$@]?\w+\(|['"[\]{}]/.test(tok)) return false;            // код вида $_POST['pass'], fn(…)
  if (/^(?:https?:\/\/)/i.test(tok)) return false;
  if (/^[а-яёіїєґ]+$/i.test(tok)) return false;                    // одно русское/укр. слово — не пароль
  if (strict) return /\d/.test(tok) && /[a-z]/i.test(tok) || /[^\w]/.test(tok) && /[a-z\d]/i.test(tok) || tok.length >= 12;
  return /[a-z\d]/i.test(tok);
}
const trimTail = (t) => (t.length > 5 ? t.replace(/[.,;)!?]+$/, "") : t);

function luhn(num) {
  let sum = 0, alt = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let n = num.charCodeAt(i) - 48;
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
}

const CONF_KEY = "[A-Z0-9_]*(?:PASS(?:WORD)?|PASSWD|PWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|AUTH_KEY|SALT|ACCESS_KEY|CLIENT_SECRET)[A-Z0-9_]*";

// DB_PASSWORD=… → «пароль», API_KEY=… → «ключ»
const confLabel = (name) => (/pass|pwd|парол/i.test(name) ? "пароль" : "ключ");

function redactLine(line, found) {
  let out = line;

  // 0) конфиги: .env (DB_PASSWORD=…), wp-config.php (define('DB_PASSWORD','…')), JSON ("password": "…")
  out = out.replace(new RegExp(`(define\\(\\s*['"]${CONF_KEY}['"]\\s*,\\s*['"])([^'"]{4,})(['"])`, "gi"),
    (m, a, v, c) => { found.push(confLabel(a)); return a + tag(confLabel(a)) + c; });
  out = out.replace(new RegExp(`^(\\s*(?:export\\s+)?${CONF_KEY}\\s*[=:]\\s*)(["']?)([^"'\\s][^"']*?)\\2(\\s+#.*)?$`, "i"),
    (m, a, q, v, tail = "") => {
      if (v.length < 4 || /^(null|none|false|true|changeme|your[_-].*|xxx+|\*+|<.*>|\$\{.*\})$/i.test(v.trim())) return m;
      found.push(confLabel(a)); return a + q + tag(confLabel(a)) + q + tail;
    });
  out = out.replace(/("[\w-]*(?:pass(?:word)?|passwd|pwd|secret|token|api[_-]?key|private[_-]?key)[\w-]*"\s*:\s*")([^"]{4,})(")/gi,
    (m, a, v, c) => { found.push(confLabel(a)); return a + tag(confLabel(a)) + c; });

  // 1) логин/пароль: admin / Qwe123  → скрываем всё, кроме первого значения
  out = out.replace(new RegExp(`((?:логин|login|user(?:name)?|email|почта)\\s*[/|]\\s*(?:${PW_WORDS})\\s*[:=—–-]?\\s*)(\\S+)(\\s*[/|:]\\s*|\\s+)(\\S+)`, "giu"),
    (m, pre, login, sep, pw) => { found.push("пароль"); return pre + login + sep + tag("пароль"); });

  // 2) пароль: XXX / password=XXX / пароль XXX
  out = out.replace(new RegExp(`(^|[^\\p{L}\\d_])(${PW_WORDS})(\\s*(?:[:=—–-]|это|is)\\s*|\\s+)(["«']?)([^\\s"»']+)\\4`, "giu"),
    (m, lead, word, sep, q, val) => {
      if (val.startsWith("[🔒")) return m;
      const v = trimTail(val);
      const strict = !/[:=—–-]|это|is/.test(sep); // без двоеточия — требуем «похожесть» на пароль
      if (!looksSecret(v, strict)) return m;
      found.push(/cvv|cvc/i.test(word) ? "CVV" : /пин|pin/i.test(word) ? "PIN-код" : "пароль");
      return lead + word + sep + q + tag(/cvv|cvc/i.test(word) ? "CVV" : /пин|pin/i.test(word) ? "PIN-код" : "пароль") + val.slice(v.length) + q;
    });

  // 2b) cvv 123 / pin 4521 — короткие цифровые коды
  out = out.replace(/(^|[^\p{L}\d_])(cvv2?|cvc2?|пин(?:-?код)?|pin(?:\s*code)?)(\s*[:=—–-]?\s*)(\d{3,8})(?!\d)/giu,
    (m, lead, word, sep, val) => { const l = /cvv|cvc/i.test(word) ? "CVV" : "PIN-код"; found.push(l); return lead + word + sep + tag(l); });

  // 2c) «пароль от админки Kd8#mP2x» — до 4 слов между словом и значением, значение явно похоже на пароль
  out = out.replace(new RegExp(`(^|[^\\p{L}\\d_])((?:${PW_WORDS})(?:\\s+[\\p{L}-]+){1,4}\\s*[:=—–-]?\\s+)(["«']?)([^\\s"»']+)\\3`, "giu"),
    (m, lead, pre, q, val) => {
      if (val.startsWith("[🔒")) return m;
      const v = trimTail(val);
      if (!looksSecret(v, true) || /^[\p{L}]+$/u.test(v) && !/\d/.test(v)) return m;
      found.push("пароль");
      return lead + pre + q + tag("пароль") + val.slice(v.length) + q;
    });

  // 2d) пароль приложения WordPress: abcd EFGH 1234 ijkl MNOP 5678
  out = out.replace(/\b(?:[A-Za-z0-9]{4}\s){5}[A-Za-z0-9]{4}\b/g, (m) => {
    if (!/\d/.test(m) || !/[a-z]/i.test(m)) return m;
    found.push("пароль приложения"); return tag("пароль приложения");
  });

  // 3) api key: XXX / token=XXX  (только с разделителем)
  out = out.replace(new RegExp(`(^|[^\\p{L}\\d_])(${KEY_WORDS})(\\s*[:=—–-]\\s*|\\s+это\\s+)(["«']?)([^\\s"»']+)\\4`, "giu"),
    (m, lead, word, sep, q, val) => {
      if (val.startsWith("[🔒")) return m;
      const v = trimTail(val);
      if (v.length < 8 || !/[a-z\d]/i.test(v) || /^[а-яёіїєґ]+$/i.test(v) || /^https?:/i.test(v)) return m;
      found.push("ключ");
      return lead + word + sep + q + tag("ключ") + val.slice(v.length) + q;
    });

  // 4) ссылки с паролем: https://user:pass@host
  out = out.replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/gi, (m, a, pw, c) => { found.push("пароль в ссылке"); return a + tag("пароль") + c; });

  // 5) секреты в параметрах ссылок: ?token=…&key=…
  out = out.replace(/([?&](?:token|key|apikey|api_key|secret|password|pass|pwd|auth|signature|sig|access_token)=)([^&\s#]{8,})/gi,
    (m, a, v) => { found.push("ключ в ссылке"); return a + tag("ключ"); });

  // 6) email / пароль  или  email:пароль
  out = out.replace(/\b([\w.+-]+@[\w-]+\.[\w.-]+)(\s*[/|]\s*|:|\s+)([^\s/|]{6,64})(?=\s|$)/g, (m, mail, sep, pw) => {
    if (pw.startsWith("[🔒") || /^[а-яёіїєґ]+$/i.test(pw) || /\.(com|net|org|ua|ru|io|dev)$/i.test(pw)) return m;
    if (!(/\d/.test(pw) && /[a-z]/i.test(pw)) && !/[^\w]/.test(pw)) return m;
    found.push("пароль");
    return mail + sep + tag("пароль");
  });

  // 7) номера карт (13–19 цифр, проверка Луна) → оставляем последние 4
  out = out.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
    const d = m.replace(/\D/g, "");
    if (d.length < 13 || d.length > 19 || !luhn(d) || /^(\d)\1+$/.test(d)) return m;
    found.push("номер карты");
    return tag(`номер карты •••• ${d.slice(-4)}`);
  });

  // 8) длинные случайные строки (похоже на ключ): 32+ символов, есть и буквы разного регистра, и цифры
  out = out.replace(/(^|[\s:=("'«])([A-Za-z0-9_+/=-]{32,})(?=$|[\s)"'».,;])/g, (m, lead, tok) => {
    if (!/[a-z]/.test(tok) || !/[A-Z]/.test(tok) || !/\d/.test(tok)) return m;
    if (/^[A-Za-z]+[-_][A-Za-z]+/.test(tok) && !/\d{3}/.test(tok)) return m; // длинные-слова-через-дефис
    found.push("ключ");
    return lead + tag("ключ");
  });
  return out;
}

function redact(text) {
  const found = [];
  if (!text) return { text, found };
  let t = String(text);
  for (const p of PATTERNS) t = t.replace(p.re, () => { found.push(p.label); return tag(p.label); });

  const lines = t.split("\n").map((ln) => redactLine(ln, found));

  // 9) блок доступов: строка с «доступ/админка/логин/ftp…», дальше короткие строки-значения.
  //    Строка из одного «слова» со смесью букв/цифр/символов → пароль.
  let ctx = 0;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (ACCESS_WORDS.test(ln) || new RegExp(PW_WORDS, "iu").test(ln)) { ctx = 4; continue; }
    if (ctx > 0) {
      ctx--;
      if (/^\S{6,64}$/.test(ln) && !ln.startsWith("[🔒") && !/^https?:|^www\.|@|^\+?\d[\d\s()-]+$/.test(ln)
          && /\d/.test(ln) && /[a-zа-я]/i.test(ln) && (/[A-ZА-Я]/.test(ln) || /[^\w]/.test(ln))) {
        lines[i] = lines[i].replace(ln, tag("пароль"));
        found.push("пароль");
      }
    }
  }
  return { text: lines.join("\n"), found: [...new Set(found)] };
}

// Текстовые файлы, которые имеет смысл проверять (доступы часто шлют в .txt/.env)
const TEXT_EXT = /\.(txt|env|json|ya?ml|ini|conf|cfg|csv|md|xml|log|sql|php|js|ts|py|sh|htaccess)$/i;

// Английский chat.md: те же правила, пометки по-английски.
const EN_LABELS = {
  "приватный ключ": "private key", "токен бота Telegram": "Telegram bot token", "API-ключ OpenAI/Anthropic": "OpenAI/Anthropic API key",
  "ключ Stripe": "Stripe key", "ключ WooCommerce": "WooCommerce key", "токен Shopify": "Shopify token", "токен GitHub": "GitHub token",
  "токен Slack": "Slack token", "ключ AWS": "AWS key", "ключ Google": "Google key", "токен Google": "Google token",
  "ключ SendGrid": "SendGrid key", "ключ Mailchimp": "Mailchimp key", "токен": "token", "ключ": "key", "пароль": "password",
  "PIN-код": "PIN", "пароль приложения": "app password", "пароль/ключ из конфига": "password/key from config",
  "пароль/ключ": "password/key", "пароль в ссылке": "password in URL", "ключ в ссылке": "key in URL", "номер карты": "card number",
};
const enLabel = (l) => EN_LABELS[l] || l.replace(/^номер карты/, "card number");
function redactLang(text, lang) {
  const r = redact(text);
  if (lang !== "en" || !r.found.length) return r;
  return {
    text: r.text.replace(/\[🔒 скрыто: ([^\]]+)\]/g, (_, l) => `[🔒 hidden: ${enLabel(l)}]`),
    found: r.found.map(enLabel),
  };
}

module.exports = { redact, redactLang, TEXT_EXT, tag };
