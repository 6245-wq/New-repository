import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DEFAULT_OPTIONS, normalizeOptions } from '../src/config.js'
import { expandHomePath, resolveDshHome } from '../src/home.js'

test('resolves the DSH home in documented order', () => {
  const explicit = resolveDshHome('~/custom', { DSH_HOME: 'D:\\env-home' })
  assert.equal(explicit, path.resolve(path.join(os.homedir(), 'custom')))
  assert.equal(resolveDshHome('', { DSH_HOME: 'D:\\env-home' }), path.resolve('D:\\env-home'))
  assert.equal(resolveDshHome(undefined, { DSH_HOME: '   ' }), path.join(os.homedir(), '.dsh'))
  assert.equal(resolveDshHome(undefined, {}), path.join(os.homedir(), '.dsh'))
})

test('expands only user-home tilde forms', () => {
  assert.equal(expandHomePath('~'), os.homedir())
  assert.equal(expandHomePath('~/notes'), path.join(os.homedir(), 'notes'))
  assert.equal(expandHomePath('~\\notes'), path.join(os.homedir(), 'notes'))
  assert.equal(expandHomePath('~alice/notes'), '~alice/notes')
  assert.equal(expandHomePath('/var/tmp'), '/var/tmp')
})

test('normalizes and clamps plugin options', () => {
  const options = normalizeOptions({
    home: 'D:\\dsh-home',
    maxSessions: 0,
    maxTurns: 9999,
    maxSteps: '6',
    maxTools: null,
    cacheMs: -10,
    refreshMs: 100,
    unknown: true,
  })
  assert.equal(options.home, path.resolve('D:\\dsh-home'))
  assert.equal(options.maxSessions, 1)
  assert.equal(options.maxTurns, 500)
  assert.equal(options.maxSteps, 6)
  assert.equal(options.maxTools, DEFAULT_OPTIONS.maxTools)
  assert.equal(options.cacheMs, 0)
  assert.equal(options.refreshMs, 2000)
})

test('defaults need no configuration', () => {
  const options = normalizeOptions()
  assert.equal(options.maxSessions, DEFAULT_OPTIONS.maxSessions)
  assert.equal(options.maxTurns, DEFAULT_OPTIONS.maxTurns)
  assert.equal(options.cacheMs, DEFAULT_OPTIONS.cacheMs)
  assert.equal(path.isAbsolute(options.home), true)
})
