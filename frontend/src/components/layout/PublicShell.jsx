import { Link } from "react-router"
import { Moon, Sun } from "lucide-react"
import styles from "./PublicShell.module.css"

// The frame around pages anyone can open without an account (the Learn section).
export function PublicShell({ theme, onToggleTheme, onSignIn, children }) {
  const themeLabel = theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skip}>Skip to content</a>
      <header className={styles.bar}>
        <Link to="/learn" className={styles.logo} aria-label="FinMate AI, all lessons">
          <span className={styles.mark} aria-hidden="true">₹</span>
          <span className={styles.word} aria-hidden="true">FinMate <span className="grad-text">AI</span></span>
          <span className={styles.section} aria-hidden="true">Learn</span>
        </Link>
        <span className={styles.spacer} />
        <button type="button" className="icon-btn" onClick={onToggleTheme} aria-label={themeLabel} title={themeLabel}>
          {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </button>
        <button type="button" className={`fm-btn ${styles.signIn}`} onClick={onSignIn}>Sign in</button>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
    </div>
  )
}
