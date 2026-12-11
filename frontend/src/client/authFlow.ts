import { clientApi, type Account } from './api'

export type Challenge = { id: string; image: string }

export function login(email: string, password: string, signal?: AbortSignal) {
  return clientApi<Account>('/auth/login', 'POST', { email, password }, signal)
}

export function fetchChallenge(signal?: AbortSignal) {
  return clientApi<Challenge>('/auth/registration-challenge', 'POST', undefined, signal)
}

export function register(input: {
  email: string; nickname: string; password: string; challenge_id: string; challenge_answer: string
}, signal?: AbortSignal) {
  return clientApi<void>('/auth/register', 'POST', input, signal)
}
