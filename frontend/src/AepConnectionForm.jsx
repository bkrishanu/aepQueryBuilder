import { Upload, ShieldCheck, Layers, Plug, Unplug, ChevronDown, X } from 'lucide-react'
import Btn, { IconBtn } from './Button.jsx'
import { ErrorPanel } from './QueryPane.jsx'
import { C, inputCls } from './tokens.js'
import { Label, ReadonlyField } from './ui.jsx'

/** AEP API mode: config upload, org / tenant, Load Sandboxes, sandbox picker and Connect. */
export default function AepConnectionForm({
  session, uploading, onUpload, handleForgetConfig, connStatus, org, tenant,
  handleLoadSandboxes, loadingSandboxes, sandboxNotice, onDismissNotice,
  sandboxes, selectedSandbox, onSandboxChange, handleConnect, handleDisconnect, connecting,
}) {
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
          <Label>Sandbox</Label>
          <div className="relative">
            <select
              value={selectedSandbox}
              onChange={e => onSandboxChange(e.target.value)}
              disabled={sandboxes.length === 0 || connStatus === 'connected' || connecting}
              className={`${inputCls} appearance-none pr-9 cursor-pointer`}
            >
              <option value="">— Select a Sandbox —</option>
              {sandboxes.map(s => <option key={s.name} value={s.name}>{s.title}</option>)}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          </div>
        </div>
        <div className="col-span-12 md:col-span-3 lg:col-span-2">
          {connStatus === 'connected' ? (
            <Btn variant="danger" icon={Unplug} onClick={handleDisconnect} className="w-full">
              Disconnect
            </Btn>
          ) : (
            <Btn variant="primary" icon={Plug} onClick={handleConnect} disabled={!selectedSandbox} loading={connecting} className="w-full">
              {connecting ? 'Connecting…' : 'Connect'}
            </Btn>
          )}
        </div>
      </div>
    </>

  )
}
