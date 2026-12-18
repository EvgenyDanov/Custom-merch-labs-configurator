import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseContacts, telegramProfile } from '../../shared/contact';

test('Telegram в админке: из ссылки извлекается полный ник, даже если ссылка длиннее 33 символов', () => {
  const username = 'sample_sample_merch_merch';
  const url = 'https://t.me/' + username;
  assert.equal(url.length, 38);
  for (const raw of [url, '  @' + username.toUpperCase() + ' ', username, 't.me/' + username + '/',
    'https://telegram.me/' + username + '?profile', 'http://t.me/' + username]) {
    assert.deepEqual(telegramProfile(raw, 'account'), {username});
  }
  const longest = 'a'.repeat(32);
  assert.deepEqual(telegramProfile('https://t.me/' + longest, 'account'), {username:longest});
  assert.deepEqual(telegramProfile('https://t.me/Example_Bot?start=test', 'bot'), {username:'example_bot'});
  for (const raw of [url.slice(0,33), '@' + username.slice(0,20)]) {
    const parsed = telegramProfile(raw, 'account');
    assert.ok('error' in parsed && parsed.error.includes('обрезан'));
  }
});

test('Telegram в админке: отклоняются посты, приглашения, чужие домены и некорректные ники', () => {
  for (const raw of ['https://t.me/owner/123', 'https://t.me/+xyz123', 'https://t.me.evil.org/owner',
    't.me/owner@host.com', 'https://t.me/@owner', '@@owner', 'a'.repeat(33), 'abcd', 'имя', null, 123]) {
    assert.ok('error' in telegramProfile(raw, 'account'));
  }
  assert.ok('error' in telegramProfile('https://t.me/owner', 'bot'));
});

const client = { name: 'Анна-Мария', phone: '+7 (900) 123-45-67' };
test('Контакты: имя и телефон обязательны даже при наличии почты', () => {
  for (const bad of [{ name: '' }, { name: '123' }, { phone: '123' }, { phone: '' }, { phone: 'a+79001234567' },
    { phone: '+7 912 345 67 891' }, { phone: true },{ phone: '0000000000' }]) {
    assert.throws(() => parseContacts({ ...client, email: 'user@example.ru', ...bad }));
  }
  assert.deepEqual(parseContacts(client), {...client, email:'', comment:''});
});

test('Контакты: проверка каждого канала и нормализация ссылок', () => {
  for (const bad of [{ email: '@handle' }, { email: 'x@host' }, { email: 'a..b@mail.ru' }, { email: 'user@domain..ru' },
    { vk: 'https://vk.com.evil.example/user' }, { vk: 'https://vk.com/feed' }, { vk: 'https://vk.com/' },
    { vk: '@handle' }, { telegram: 'https://t.me/handle' }, { telegram: 'name@example.com' }, { telegram: 'Юлия' }]) {
    assert.throws(() => parseContacts({ ...client, ...bad }));
  }
  assert.equal(parseContacts({...client, telegram:'user_name'}).telegram, '@user_name');
  assert.equal(parseContacts({...client, vk:'vk.com/id1234'}).vk, 'https://vk.com/id1234');
  assert.equal(parseContacts({...client, email:'a.test+shirt@example.ru'}).email, 'a.test+shirt@example.ru');
});

test('Контакты: только один дополнительный способ связи, пустые поля игнорируются', () => {
  const telegram = '@user_name', vk = 'vk.com/id1234', email = 'a@example.ru';
  for (const pair of [{telegram, vk}, {telegram, email}, {vk, email}, {telegram, vk, email}]) {
    assert.throws(() => parseContacts({...client, ...pair}), /один способ связи/);
  }
  assert.deepEqual(parseContacts({...client, telegram:'  ', vk:'', email}), {...client, email, comment:''});
});
