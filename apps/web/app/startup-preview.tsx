import {
  ArrowUp,
  CreditCard,
  MessageSquare,
  Plus,
  UserPlus,
} from "lucide-react";
import { IntegrationIcon } from "@/components/integration-icon";
import styles from "./hero.module.css";

function Signup() {
  return (
    <div className={styles.signup}>
      <div className={styles.bar}>Auth / Signup</div>
      <div className={styles.signupForm}>
        <h3>Create your account</h3>
        <div className={styles.field}>Name</div>
        <div className={styles.field}>Email</div>
        <div className={styles.field}>Password</div>
        <div className={styles.createAccount}>Create account</div>
        <p>
          Already registered? <span>Sign in</span>
        </p>
      </div>
    </div>
  );
}

function Billing() {
  return (
    <div className={styles.billing}>
      <div className={styles.bar}>Account / Billing</div>
      <div className={styles.invoice}>
        <div className={styles.row}>
          Pro plan <span>Active</span>
        </div>
        <p>
          <strong>$4.99</strong> / month
        </p>
        <div className={styles.row}>
          Token usage <span>180K / 500K</span>
        </div>
        <div className={styles.meter} />
        <div className={styles.manage}>Manage subscription</div>
      </div>
    </div>
  );
}

function Workspace() {
  return (
    <div className={styles.workspace}>
      <div className={styles.bar}>Alex’s workspace</div>
      <div className={styles.chat}>
        <p className={styles.prompt}>
          Update the launch plan with what shipped today.
        </p>
        <div className={styles.read}>
          <IntegrationIcon id="github" />
          Reviewed 6 merged pull requests
        </div>
        <div className={styles.write}>
          <IntegrationIcon id="notion" />
          Updated the launch plan in Notion
        </div>
        <p className={styles.answer}>
          I marked team invites and CSV export as shipped. Single sign-on is
          still in review.
        </p>
      </div>
      <div className={styles.composer}>
        <Plus size={16} /> Message your agent…
        <ArrowUp size={24} />
      </div>
    </div>
  );
}

const views = [
  { value: "workspace", label: "Workspace", icon: MessageSquare },
  { value: "signup", label: "Sign up", icon: UserPlus },
  { value: "billing", label: "Billing", icon: CreditCard },
];

export function StartupPreview() {
  return (
    <figure
      className={styles.demo}
      aria-label="Example generated app with signup, a private agent and optional billing"
    >
      <fieldset className={styles.views}>
        <legend className="sr-only">Preview screen</legend>
        {views.map(({ value, label, icon: Icon }) => (
          <label key={value}>
            <input
              className="sr-only"
              type="radio"
              name="startup-preview"
              value={value}
              defaultChecked={value === "workspace"}
            />
            <Icon aria-hidden size={15} /> {label}
          </label>
        ))}
      </fieldset>
      <Signup />
      <Workspace />
      <Billing />
    </figure>
  );
}
