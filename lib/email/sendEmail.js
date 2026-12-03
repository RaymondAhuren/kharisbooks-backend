import "server-only";
import { Resend } from "resend";

const apiKey = process.env.RESEND_API_KEY;
const emailFrom = process.env.EMAIL_FROM;

if (!apiKey) {
  throw new Error("RESEND_API_KEY is missing from environment variables.");
}

if (!emailFrom) {
  throw new Error("EMAIL_FROM is missing from environment variables.");
}

const resend = new Resend(apiKey);

export async function sendEmail({ to, subject, html, text }) {
  if (!to || !subject || !html) {
    throw new Error("Recipient, subject and HTML content are required.");
  }

  const { data, error } = await resend.emails.send({
    from: emailFrom,
    to,
    subject,
    html,
    ...(text ? { text } : {}),
  });

  if (error) {
    console.error("Resend email error:", error);
    throw new Error("Unable to send email.");
  }

  return data;
}