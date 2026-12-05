import { SlidersHorizontal, Plug, Unplug } from 'lucide-react'
import Btn from './Button.jsx'
import ConnectionProfiles from './ConnectionProfiles.jsx'
import { C, inputCls, labelCls } from './tokens.js'
import { Label } from './ui.jsx'

/** Direct Connection mode: saved profiles, connect-string paste, the Postgres fields and Connect. */
export default function DirectConnectionForm({
  connStatus, profiles, setProfiles, applyProfile, addLog,
  connectString, setConnectString, handleParseConnectString,
  directHost, setDirectHost, directPort, setDirectPort, defaultPort, directDb, setDirectDb,
  directUser, setDirectUser, directPwd, setDirectPwd,
  handleConnect, handleDisconnect, connecting,
}) {
  // fixed while connected, and while Connect is in progress (the page must show
  // the connection that is being made)
  const locked = connStatus === 'connected' || connecting
  return (

    <>
    {connStatus !== 'connected' && (
      <fieldset disabled={connecting} className="m-0 min-w-0 border-0 p-0">
        <ConnectionProfiles
          profiles={profiles}
          onChange={setProfiles}
          fields={{ host: directHost, port: directPort, dbName: directDb, user: directUser }}
          onApply={applyProfile}
          addLog={addLog}
          inputClassName={inputCls}
          labelClassName={labelCls}
        />
        <div className={`border-t ${C.divider} my-4`} />
        <div className="grid grid-cols-12 gap-x-4 gap-y-3 items-end">
          <div className="col-span-12 md:col-span-9 lg:col-span-10">
            <Label>Connect String (optional)</Label>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={connectString}
              onChange={e => setConnectString(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && connectString.trim()) handleParseConnectString() }}
              placeholder='Paste psql "sslmode=require host=… port=… dbname=… user=… password=…" or postgresql://…'
              className={`${inputCls} font-mono`}
            />
          </div>
          <div className="col-span-12 md:col-span-3 lg:col-span-2">
            <Btn variant="secondary" icon={SlidersHorizontal} onClick={handleParseConnectString} disabled={!connectString.trim()} className="w-full">
              Fill Fields
            </Btn>
          </div>
        </div>
        <div className={`border-t ${C.divider} my-4`} />
      </fieldset>
    )}
    <div className="grid grid-cols-12 gap-x-4 gap-y-3 items-end">
      {/* Host — 4 cols */}
      <div className="col-span-12 md:col-span-8 lg:col-span-4">
        <Label>Host</Label>
        <input
          type="text"
          value={directHost}
          onChange={e => setDirectHost(e.target.value)}
          placeholder="e.g. foo.platform-query.adobe.io"
          disabled={locked}
          className={inputCls}
        />
      </div>

      {/* Port — 1 col */}
      <div className="col-span-6 md:col-span-4 lg:col-span-1">
        <Label>Port</Label>
        <input
          type="text"
          value={directPort}
          onChange={e => setDirectPort(e.target.value)}
          placeholder={defaultPort}
          disabled={locked}
          className={inputCls}
        />
      </div>

      {/* DB Name — 2 cols */}
      <div className="col-span-6 md:col-span-4 lg:col-span-2">
        <Label>Database</Label>
        <input
          type="text"
          value={directDb}
          onChange={e => setDirectDb(e.target.value)}
          placeholder="dbname"
          disabled={locked}
          className={inputCls}
        />
      </div>

      {/* User — 2 cols */}
      <div className="col-span-6 md:col-span-4 lg:col-span-2">
        <Label>User</Label>
        <input
          type="text"
          value={directUser}
          onChange={e => setDirectUser(e.target.value)}
          placeholder="username"
          disabled={locked}
          className={inputCls}
        />
      </div>

      {/* Password — 1 col */}
      <div className="col-span-6 md:col-span-4 lg:col-span-1">
        <Label>Password</Label>
        <input
          type="password"
          value={directPwd}
          onChange={e => setDirectPwd(e.target.value)}
          placeholder="••••••"
          disabled={locked}
          className={inputCls}
        />
      </div>

      {/* Connect / Disconnect — 2 cols */}
      <div className="col-span-12 lg:col-span-2">
        {connStatus === 'connected' ? (
          <Btn variant="danger" icon={Unplug} onClick={handleDisconnect} className="w-full">
            Disconnect
          </Btn>
        ) : (
          <Btn
            variant="primary"
            icon={Plug}
            onClick={handleConnect}
            disabled={!directHost || !directDb || !directUser}
            loading={connecting}
            className="w-full"
          >
            {connecting ? 'Connecting…' : 'Connect'}
          </Btn>
        )}
      </div>
    </div>
    </>

  )
}
