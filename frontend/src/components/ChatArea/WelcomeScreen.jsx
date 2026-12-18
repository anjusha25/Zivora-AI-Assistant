import {
  CodeIcon,
  CompassIcon,
  FileTextIcon,
  SparklesIcon,
  ZivoraLogo,
} from '../Icons/Icons.jsx';
import { SUGGESTED_PROMPTS } from '../../utils/suggestedPrompts.js';
import './WelcomeScreen.css';

const ICON_MAP = {
  code: CodeIcon,
  compass: CompassIcon,
  file: FileTextIcon,
  sparkles: SparklesIcon,
};

export default function WelcomeScreen({ userName, onSelectPrompt, disabled = false }) {
  return (
    <section className="welcome" aria-labelledby="welcome-heading">
      <div className="welcome__hero">
        <div className="welcome__logo-ring">
          <ZivoraLogo size={46} />
        </div>
        <h2 id="welcome-heading" className="welcome__title">
          {userName ? `Welcome back, ${userName}` : 'Welcome to ZIVORA'}
        </h2>
        <p className="welcome__subtitle">
          Your full-stack AI workspace powered by Google Gemini through the ZIVORA Django API.
          Start a conversation below or choose a suggested prompt.
        </p>
      </div>

      <div className="welcome__prompts" role="list" aria-label="Suggested prompts">
        {SUGGESTED_PROMPTS.map((item) => {
          const IconComponent = ICON_MAP[item.icon] || SparklesIcon;
          return (
            <button
              key={item.id}
              type="button"
              className="prompt-card"
              onClick={() => onSelectPrompt(item.prompt)}
              disabled={disabled}
              role="listitem"
            >
              <div className="prompt-card__top">
                <span className="prompt-card__icon">
                  <IconComponent size={17} />
                </span>
                <span className="prompt-card__category">{item.category}</span>
              </div>
              <span className="prompt-card__title">{item.title}</span>
              <span className="prompt-card__desc">{item.description}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
