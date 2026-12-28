import type { Message, Values } from '../../i18n/translate';

/** Asks a question the app offers. Callers pass the Vietnamese source: the chat
 * shows it in the app's language and the server reads the original. */
export type AskQuestion = (message: Message, values?: Values) => void;
