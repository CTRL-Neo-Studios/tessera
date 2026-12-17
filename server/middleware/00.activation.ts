import { defineEventHandler } from 'nuxt/server'
import { requireActivation } from '../storage/activation'

// Includes authentication itself: a restored session must not become an operator session.
export default defineEventHandler(() => requireActivation())
