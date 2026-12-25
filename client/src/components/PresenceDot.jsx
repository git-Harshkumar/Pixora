import React from 'react'

const SIZES = {
  sm: 'w-2.5 h-2.5',
  md: 'w-3 h-3',
}

/**
 * Green when the other person has a live connection, grey when they do not.
 * The state comes from the socket (presence:update), not a poll.
 */
const PresenceDot = ({ online = false, size = 'sm', className = '' }) => (
  <span
    role="img"
    aria-label={online ? 'Online' : 'Offline'}
    title={online ? 'Online' : 'Offline'}
    data-online={online ? 'true' : 'false'}
    className={`${SIZES[size] || SIZES.sm} inline-block rounded-full ring-2 ring-surface-card shrink-0 ${
      online ? 'bg-emerald-500' : 'bg-gray-600'
    } ${className}`}
  />
)

export default PresenceDot
