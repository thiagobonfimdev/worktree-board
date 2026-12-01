import { useEffect, useState } from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { auth } from '../cloud/firebase'
import { logOut, resendVerification } from '../cloud/api'
import { Login } from './Login'
import { Home } from './Home'

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [, rerender] = useState(0)
  useEffect(() => onAuthStateChanged(auth, setUser), [])

  if (user === undefined) return <p className="pad muted">Carregando…</p>
  if (!user) return <Login />
  if (!user.emailVerified) return <VerifyEmail user={user} onChecked={() => rerender((n) => n + 1)} />
  return <Home user={user} />
}

function VerifyEmail({ user, onChecked }: { user: User; onChecked: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <div className="center">
      <div className="panel narrow">
        <h1>Confirme seu e-mail</h1>
        <p>Mandamos um link de confirmação para <b>{user.email}</b>. Os convites são por e-mail, então o acesso só libera depois da confirmação.</p>
        {msg && <p className="muted">{msg}</p>}
        <div className="row">
          <button className="primary" onClick={async () => {
            await user.reload()
            await user.getIdToken(true) // refresh the token so the rules see email_verified
            if (!user.emailVerified) setMsg('Ainda não confirmado. Abra o link do e-mail e tente de novo.')
            onChecked()
          }}>Já confirmei</button>
          <button onClick={async () => {
            await resendVerification()
            setMsg('Link enviado de novo.')
          }}>Reenviar link</button>
          <button onClick={logOut}>Sair</button>
        </div>
      </div>
    </div>
  )
}
