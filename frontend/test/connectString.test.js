import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseConnectString } from '../src/connectString.js'

test('the psql "…" form AEP copies from its Credentials panel', () => {
  assert.deepEqual(
    parseConnectString('psql "sslmode=require   host=acme.platform-query.adobe.io   port=80   dbname=prod:all   user=ORG@AdobeOrg   password=tok.en=="'),
    { host: 'acme.platform-query.adobe.io', port: '80', dbName: 'prod:all', user: 'ORG@AdobeOrg', password: 'tok.en==', sslmode: 'require' },
  )
})

test('libpq key=value with quoted values and escapes', () => {
  assert.deepEqual(
    parseConnectString("host = db.example.com dbname='my db' user=ana password='it\\'s'"),
    { host: 'db.example.com', dbName: 'my db', user: 'ana', password: "it's" },
  )
  assert.equal(parseConnectString('hostaddr=10.0.0.5 dbname=x').host, '10.0.0.5')
})

test('postgres:// and postgresql:// URIs, with percent-encoding and query parameters', () => {
  assert.deepEqual(
    parseConnectString('postgresql://ana:p%40ss@db.example.com:5432/sales?sslmode=require'),
    { host: 'db.example.com', port: '5432', dbName: 'sales', user: 'ana', password: 'p@ss', sslmode: 'require' },
  )
  assert.equal(parseConnectString('postgres://h/db?user=bob').user, 'bob')
})

test('only keys present are returned', () => {
  assert.deepEqual(parseConnectString('host=h'), { host: 'h' })
})

test('unusable input throws a readable error', () => {
  assert.throws(() => parseConnectString('   '), /empty/)
  assert.throws(() => parseConnectString('host'), /Expected "="/)
  assert.throws(() => parseConnectString("password='open"), /Unterminated/)
  assert.throws(() => parseConnectString('application_name=psql'), /No host/)
  assert.throws(() => parseConnectString('postgres://['), /Invalid postgres/)
})

test('a postgres:// URI with an IPv6 address fills the host without brackets', () => {
  assert.deepEqual(parseConnectString('postgres://u@[2001:db8::5]:5432/db'), { host: '2001:db8::5', port: '5432', dbName: 'db', user: 'u' })
})
