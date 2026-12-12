import { useNavigate } from 'react-router-dom';
import sceneUrl from '../assets/scifi_control_room.jpg';
import { LoginCard } from '../components/login/LoginCard';
import { SceneOverlay, type AuthTab } from '../components/login/SceneOverlay';
import '../styles/auth.css';

interface AuthFoundationPageProps {
  mode: 'login' | 'register' | 'forgot-password';
}

export default function AuthFoundationPage({ mode }: AuthFoundationPageProps) {
  const navigate = useNavigate();

  const tab: AuthTab =
    mode === 'register' ? 'register' : mode === 'forgot-password' ? 'forgot' : 'login';

  const handleTabChange = (nextTab: AuthTab) => {
    const targetPath =
      nextTab === 'register'
        ? '/register'
        : nextTab === 'forgot'
          ? '/forgot-password'
          : '/login';
    navigate(targetPath);
  };

  return (
    <main className="rh-page">
      <div className="rh-backdrop" aria-hidden="true" />
      <div className="rh-column">
        <img
          className="rh-scene-img"
          src={sceneUrl}
          alt=""
          width={768}
          height={1376}
          fetchPriority="high"
          decoding="async"
        />
        <SceneOverlay onNavigate={handleTabChange} />
        <LoginCard tab={tab} onTab={handleTabChange} />
      </div>
    </main>
  );
}
