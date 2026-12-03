const { redact } = require("../src/redact");
const HIDE = [
  "Пароль: Qwe123!@#",
  "пароль от админки Kd8#mP2x",
  "password=SuperSecret2024",
  "логин/пароль: admin / Rf7$kLq2",
  "Login: admin Password: hunter2go",
  "pass - 7hG2kq9Lx",
  "Доступ в WP:\nadmin\nXk9#pL2qR!",
  "FTP\nftp.site.com\nuser123\nHf8kQ2xPz9",
  "api key: sk-proj-abcdefghijklmnopqrstuvwxyz123456",
  "ключ: 8f3kD9sL2mQ7xP4z",
  "Токен бота 7412345678:AAHk3jDf9sLqP2mX8vZ1cT6yR4wN0bU5eGh",
  "ck_0123456789abcdef0123456789abcdef01234567",
  "shpat_0123456789abcdef0123456789abcdef",
  "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
  "AKIAIOSFODNN7EXAMPLE",
  "AIzaSyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY",
  "https://admin:Pa55word@ftp.example.com/dir",
  "https://site.com/api?token=abcDEF123456789xyz&x=1",
  "Карта 4111 1111 1111 1111 срок 12/27",
  "cvv 123",
  "client@shop.com / Winter2024!",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
  "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nabc\n-----END RSA PRIVATE KEY-----",
  "secret: 9fK2mPq8Lz3xT7vB",
  "Bearer abcdefghij1234567890KLMNOP",
  "Вот ключ G7hJ2kL9mN4pQ8rS1tV5wX3yZ6aB0cD2",
  "пароль приложения: abcd EFGH 1234 ijkl MNOP 5678",
  "pin 4521",
  "DB_PASSWORD=Rq8#kLm2Zx",
  "export API_KEY=\"zzTopSecretValue99\"",
  "define( 'DB_PASSWORD', 'wpPass_2024!' );",
  "define('AUTH_KEY', 'k3Y-salt-Very%Long');",
  '{"username":"admin","password":"jsonPw77x"}',
];
const KEEP = [
  "Привет! Посмотрел корзину на мобильном, есть пара моментов",
  "Пароль такой же как раньше",
  "забыл пароль от почты, скину позже",
  "Нужно сделать форму смены пароля на странице аккаунта",
  "$password = $_POST['pass'];",
  "Позвони мне +380 99 123 45 67",
  "Заказ #214187 на сумму 1500 грн",
  "Цвет кнопки #229ED9, отступ 24px",
  "Купон WELCOME15 не должен работать на товары со скидкой",
  "Ссылка на макет https://www.figma.com/design/AbCdEf123/Ritual-Angels?node-id=12-345",
  "Встреча 24.10.2026 в 14:30",
  "Spain & Portugal: 24-48H European Union: 3-5 working days",
  "H1 заменить на \"Streetwear Clothing Brand with Y2K Style Designed for Fashion Icons\"",
  "Номер заказа 1234567890123",
  "Token в шапке — это иконка корзины",
  "ключ: сделай поиск по товарам",
  "Смотри, email: oleg@shop.com",
  "добавь поле password в форму регистрации",
  "Пароль от хостинга пришлю завтра",
  "пароль должен быть не короче 8 символов",
  "Пин-код на кассе убрать",
  "DB_HOST=localhost",
  "DB_PASSWORD=",
  "define( 'DB_NAME', 'ritual_db' );",
  "WP_DEBUG=true",
];
let ok = 0, bad = 0;
for (const s of HIDE) {
  const r = redact(s);
  const leaked = /Qwe123|Kd8#|SuperSecret|Rf7\$|hunter2go|7hG2|Xk9#|Hf8k|abcdefghijklmnop|8f3kD9|AAHk3|0123456789abcdef01|A1b2C3|IOSFODNN|9tSrke|Pa55word|abcDEF1234|1111 1111|cvv 123|Winter2024|dozjgN|MIIEow|9fK2m|abcdefghij123|G7hJ2k|abcd EFGH|4521|Rq8#k|zzTopSecret|wpPass_2024|k3Y-salt|jsonPw77/.test(r.text);
  if (!r.found.length || leaked) { bad++; console.log("NOT HIDDEN:", JSON.stringify(s), "→", JSON.stringify(r.text)); } else ok++;
}
for (const s of KEEP) {
  const r = redact(s);
  if (r.text !== s) { bad++; console.log("FALSE HIT:", JSON.stringify(s), "→", JSON.stringify(r.text)); } else ok++;
}
console.log(`ok ${ok}, problems ${bad}`);
console.log("пример:", redact("Доступ в админку:\nhttps://ritualangels.com/wp-admin\nлогин: oleg\nпароль: Rf7$kLq2\nКарта 4242 4242 4242 4242").text);
process.exit(bad ? 1 : 0);
