import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { InAppWebViewBanner } from './components/InAppWebViewBanner.js';
import { CapsuleRoomPage } from './pages/CapsuleRoomPage.js';
import { CreateCapsulePage } from './pages/CreateCapsulePage.js';
import { HomePage } from './pages/HomePage.js';
import { SampleRevealPage } from './pages/SampleRevealPage.js';

export function App() {
  return (
    <BrowserRouter>
      <InAppWebViewBanner />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/create" element={<CreateCapsulePage />} />
        <Route path="/c/:slug" element={<CapsuleRoomPage />} />
        <Route path="/sample" element={<SampleRevealPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
