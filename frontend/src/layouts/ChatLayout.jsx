import './ChatLayout.css';

export default function ChatLayout({ sidebar, topBar, mainContent, composer }) {
  return (
    <div className="chat-layout">
      {sidebar}
      <div className="chat-layout__main">
        {topBar}
        <main className="chat-layout__content">
          {mainContent}
          {composer}
        </main>
      </div>
    </div>
  );
}
