import { Upload, ShieldCheck, Layers, Plug, Unplug, ChevronDown, X } from 'lucide-react'
import Btn, { IconBtn } from './Button.jsx'
import { ErrorPanel } from './QueryPane.jsx'
import { C, inputCls } from './tokens.js'
import { Label, ReadonlyField } from './ui.jsx'
import { isSandboxName, normalizeSandboxInput } from './sandboxNames.js'

/**
 * AEP API mode: config upload, org / tenant, Load Sandboxes, sandbox picker and Connect.
 * sandboxEntry 'manual' (the credential may not list sandboxes) swaps the picker
 * for a text field; recentSandboxes are names typed before, offered as suggestions.
 */
export default function AepConnectionForm({
  session, uploading, onUpload, handleForgetConfig, connStatus, org, tenant,
  handleLoadSandboxes, loadingSandboxes, sandboxNotice, onDismissNotice,
  sandboxes, selectedSandbox, onSandboxChange, handleConnect, handleDisconnect, connecting,
  sandboxEntry = 'list', recentSandboxes = [], onPickFromList,
}) {
  const manual = sandboxEntry === 'manual'
  const locked = connStatus === 'connected' || connecting
  const invalidName = manual && selectedSandbox !== '' && !isSandboxName(selectedSandbox)
  const canConnect = !!selectedSandbox && !invalidName && !connecting
  return (

    <>
      <div className="grid grid-cols-12 gap-x-4 gap-y-3 items-start">
        {/* Config File — 3 cols */}
        <div className="col-span-12 md:col-span-6 lg:col-span-3">
          <Label>Config File</Label>
          <Btn variant="secondary" icon={Upload} onClick={onUpload} loading={uploading} disabled={connecting || loadingSandboxes} className="w-full">
            {uploading ? 'Verifying…' : session ? 'Re-upload Config' : 'Upload Config JSON'}
          </Btn>
          <p className="h-5 mt-1.5 text-[11px] flex items-center gap-1">
            {session && (
              <>
                <span
                  className="text-emerald-600 font-medium flex items-center gap-1"
                  title={`Credentials are encrypted in an HttpOnly cookie and never stored in the browser. Expires ${new Date(session.expiresAt).toLocaleString()}.`}
                >
                  <ShieldCheck size={13} strokeWidth={2.25} />
                  Secured in session
                </span>
                <button
                  type="button"
                  onClick={handleForgetConfig}
                  disabled={connStatus === 'connected' || loadingSandboxes}
                  title={connStatus === 'connected' ? 'Disconnect first' : loadingSandboxes ? 'Wait for the sandboxes to load' : 'Remove credentials from this browser session'}
                  className="ml-auto font-semibold text-slate-400 hover:text-rose-600 disabled:opacity-40 disabled:hover:text-slate-400 disabled:cursor-not-allowed"
                >
                  Forget
                </button>
              </>
            )}
          </p>
        </div>

        {/* Organization — 4 cols */}
        <div className="col-span-12 md:col-span-6 lg:col-span-4">
          <Label>Organization (IMS_ORG)</Label>
          <ReadonlyField value={org} placeholder="Upload config to populate" />
          <div className="hidden lg:block h-5 mt-1.5" />
        </div>

        {/* Tenant — 3 cols */}
        <div className="col-span-12 md:col-span-6 lg:col-span-3">
          <Label>Tenant</Label>
          <ReadonlyField value={tenant} placeholder="Load sandboxes to populate" />
          <div className="hidden lg:block h-5 mt-1.5" />
        </div>

        {/* Load Sandboxes — 2 cols */}
        <div className="col-span-12 md:col-span-6 lg:col-span-2">
          <span className="hidden md:block"><Label>&#8203;</Label></span>
          <Btn variant="secondary" icon={Layers} onClick={handleLoadSandboxes} disabled={!session || connecting || uploading} loading={loadingSandboxes} className="w-full">
            {loadingSandboxes ? 'Loading…' : 'Load Sandboxes'}
          </Btn>
          <div className="hidden lg:block h-5 mt-1.5" />
        </div>

        {sandboxNotice && (
          <div className="col-span-12">
            <ErrorPanel
              {...sandboxNotice}
              action={<IconBtn size="sm" variant="ghost" icon={X} label="Dismiss" onClick={onDismissNotice} />}
            />
          </div>
        )}
      </div>

      <div className={`border-t ${C.divider} my-4`} />

      {/* Sandbox + Connect row */}
      <div className="grid grid-cols-12 gap-x-4 gap-y-3 items-end">
        <div className="col-span-12 md:col-span-9 lg:col-span-10">
          {manual ? (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <Label htmlFor="aep-sandbox-name">Sandbox name</Label>
                <button
                  type="button"
                  onClick={onPickFromList}
                  disabled={locked || loadingSandboxes}
                  title="Load the organization's sandboxes again"
                  className="mb-1.5 text-[11px] font-semibold text-blue-600 hover:underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
                >
                  Pick from list
                </button>
              </div>
              <input
                id="aep-sandbox-name"
                type="text"
                list={recentSandboxes.length ? 'aep-recent-sandboxes' : undefined}
                value={selectedSandbox}
                onChange={e => onSandboxChange(normalizeSandboxInput(e.target.value))}
                onKeyDown={e => { if (e.key === 'Enter' && canConnect) handleConnect() }}
                disabled={locked}
                placeholder="e.g. prod or dev-2"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={invalidName || undefined}
                aria-describedby={invalidName ? 'aep-sandbox-name-error' : undefined}
                className={inputCls}
              />
              {recentSandboxes.length > 0 && (
                <datalist id="aep-recent-sandboxes">
                  {recentSandboxes.map(n => <option key={n} value={n} />)}
                </datalist>
              )}
            </>
          ) : (
            <>
              <Label>Sandbox</Label>
              <div className="relative">
                <select
                  value={selectedSandbox}
                  onChange={e => onSandboxChange(e.target.value)}
                  disabled={sandboxes.length === 0 || locked}
                  className={`${inputCls} appearance-none pr-9 cursor-pointer`}
                >
                  <option value="">— Select a Sandbox —</option>
                  {sandboxes.map(s => <option key={s.name} value={s.name}>{s.title}</option>)}
                </select>
                <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              </div>
            </>
          )}
        </div>
        <div className="col-span-12 md:col-span-3 lg:col-span-2">
          {connStatus === 'connected' ? (
            <Btn variant="danger" icon={Unplug} onClick={handleDisconnect} className="w-full">
              Disconnect
            </Btn>
          ) : (
            <Btn variant="primary" icon={Plug} onClick={handleConnect} disabled={!canConnect} loading={connecting} className="w-full">
              {connecting ? 'Connecting…' : 'Connect'}
            </Btn>
          )}
        </div>
        {invalidName && (
          <p id="aep-sandbox-name-error" role="alert" className="col-span-12 -mt-1 text-[11px] text-rose-600">
            A sandbox name has only lowercase letters, digits and hyphens, and starts with a letter or digit, for example <span className="font-mono">dev-2</span>.
          </p>
        )}
      </div>
    </>

  )
}
