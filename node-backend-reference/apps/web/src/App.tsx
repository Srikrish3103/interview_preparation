import { useAuth } from './auth/AuthContext';
import { Dashboard } from './components/Dashboard';
import { LoginForm } from './components/LoginForm';

export function App() {
  const { token } = useAuth();
  return token ? <Dashboard /> : <LoginForm />;
}
