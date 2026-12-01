import { useState } from 'react'
import { resetPassword, signIn, signUp } from '../cloud/api'

const messages: Record<string, string> = {
  'auth/invalid-credential': 'E-mail ou senha incorretos.',
  'auth/email-already-in-use': 'Já existe conta com esse e-mail. Use "Entrar".',
  'auth/weak-password': 'Senha fraca: use pelo menos 6 caracteres.',
  'auth/invalid-email': 'E-mail inválido.',
  'auth/too-many-requests': 'Muitas tentativas. Espere um pouco.',
}
const errText = (e: unknown) => messages[(e as { code?: string }).code ?? ''] ?? (e as Error).message

export function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      await (mode === 'in' ? signIn(email, password) : signUp(email, password))
    } catch (err) {
      setMsg({ text: errText(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="center">
      <form className="panel narrow" onSubmit={submit}>
        <div className="brand">
          <img src="/icon.png" alt="" width={44} height={44} />
          <h1>Worktree Board</h1>
        </div>
        <div className="tabs">
          <button type="button" className={mode === 'in' ? 'active' : ''} onClick={() => setMode('in')}>Entrar</button>
          <button type="button" className={mode === 'up' ? 'active' : ''} onClick={() => setMode('up')}>Criar conta</button>
        </div>
        <label className="field">
          E-mail
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          Senha
          <input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {mode === 'up' && <p className="muted small">Foi convidado? Crie a conta com o mesmo e-mail do convite.</p>}
        {msg && <p className={msg.error ? 'error-text' : 'muted'}>{msg.text}</p>}
        <button className="primary wide" disabled={busy}>{mode === 'in' ? 'Entrar' : 'Criar conta'}</button>
        {mode === 'in' && (
          <button type="button" className="link" onClick={async () => {
            if (!email) return setMsg({ text: 'Digite o e-mail para receber o link de nova senha.', error: true })
            try {
              await resetPassword(email)
              setMsg({ text: 'Se o e-mail tiver conta, o link de nova senha chega em instantes.', error: false })
            } catch (err) {
              setMsg({ text: errText(err), error: true })
            }
          }}>Esqueci a senha</button>
        )}
      </form>
    </div>
  )
}
