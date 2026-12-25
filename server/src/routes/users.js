import express from 'express'
import prisma from '../lib/prisma.js'
import { authenticate, optionalAuthenticate } from '../middleware/auth.js'
import { successResponse, errorResponse } from '../utils/response.js'
import { uploadImage } from '../utils/cloudinary.js'
import upload from '../middleware/upload.js'

const router = express.Router()

const PUBLIC_USER = {
  id: true,
  username: true,
  avatar: true,
  bio: true,
}

const requesterSelect = {
  id: true,
  createdAt: true,
  requester: { select: PUBLIC_USER },
}

// ─── GET /api/users/me/follow-requests ────────────────────────────────────────
// Follow requests waiting for the logged-in user to accept or decline.
router.get('/me/follow-requests', authenticate, async (req, res) => {
  try {
    const requests = await prisma.followRequest.findMany({
      where: { targetId: req.user.id },
      orderBy: { createdAt: 'desc' },
      select: requesterSelect,
    })
    return successResponse(res, { requests })
  } catch (err) {
    console.error('[USERS FOLLOW REQUESTS]', err)
    return errorResponse(res, 'Could not fetch follow requests', 500)
  }
})

// ─── GET /api/users/me/follow-requests/sent ───────────────────────────────────
// Requests this user is waiting on, so the UI can show "Requested".
router.get('/me/follow-requests/sent', authenticate, async (req, res) => {
  try {
    const requests = await prisma.followRequest.findMany({
      where: { requesterId: req.user.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        target: { select: PUBLIC_USER },
      },
    })
    return successResponse(res, { requests })
  } catch (err) {
    console.error('[USERS SENT FOLLOW REQUESTS]', err)
    return errorResponse(res, 'Could not fetch sent follow requests', 500)
  }
})

// ─── POST /api/users/follow-requests/:requestId/accept ────────────────────────
router.post('/follow-requests/:requestId/accept', authenticate, async (req, res) => {
  try {
    const request = await prisma.followRequest.findUnique({
      where: { id: req.params.requestId },
      select: { id: true, requesterId: true, targetId: true },
    })

    if (!request || request.targetId !== req.user.id) {
      return errorResponse(res, 'Follow request not found', 404)
    }

    const follower = await prisma.follow.upsert({
      where: {
        followerId_followingId: {
          followerId: request.requesterId,
          followingId: request.targetId,
        },
      },
      update: {},
      create: { followerId: request.requesterId, followingId: request.targetId },
    })

    await prisma.followRequest.delete({ where: { id: request.id } })

    const io = req.app.get('io')
    io?.to(request.requesterId).emit('follow:request:accepted', {
      user: { id: req.user.id, username: req.user.username, avatar: req.user.avatar },
    })

    return successResponse(
      res,
      { accepted: true, follower, user: { id: req.user.id, username: req.user.username } },
      'Follow request accepted'
    )
  } catch (err) {
    console.error('[USERS FOLLOW ACCEPT]', err)
    return errorResponse(res, 'Could not accept follow request', 500)
  }
})

// ─── POST /api/users/follow-requests/:requestId/decline ───────────────────────
router.post('/follow-requests/:requestId/decline', authenticate, async (req, res) => {
  try {
    const request = await prisma.followRequest.findUnique({
      where: { id: req.params.requestId },
      select: { id: true, targetId: true },
    })

    if (!request || request.targetId !== req.user.id) {
      return errorResponse(res, 'Follow request not found', 404)
    }

    await prisma.followRequest.delete({ where: { id: request.id } })

    return successResponse(res, { declined: true }, 'Follow request declined')
  } catch (err) {
    console.error('[USERS FOLLOW DECLINE]', err)
    return errorResponse(res, 'Could not decline follow request', 500)
  }
})

// ─── GET /api/users/:username/followers ────────────────────────────────────────
router.get('/:username/followers', optionalAuthenticate, async (req, res) => {
  try {
    const { username } = req.params
    const user = await prisma.user.findUnique({ where: { username }, select: { id: true } })
    if (!user) return errorResponse(res, 'User not found', 404)

    const followers = await prisma.follow.findMany({
      where: { followingId: user.id },
      orderBy: { follower: { username: 'asc' } },
      select: {
        follower: {
          select: {
            ...PUBLIC_USER,
            _count: { select: { followers: true } },
          },
        },
      },
    })

    return successResponse(res, { followers: followers.map((f) => f.follower) })
  } catch (err) {
    console.error('[USERS GET FOLLOWERS]', err)
    return errorResponse(res, 'Could not fetch followers', 500)
  }
})

// ─── GET /api/users/:username/following ────────────────────────────────────────
router.get('/:username/following', optionalAuthenticate, async (req, res) => {
  try {
    const { username } = req.params
    const user = await prisma.user.findUnique({ where: { username }, select: { id: true } })
    if (!user) return errorResponse(res, 'User not found', 404)

    const following = await prisma.follow.findMany({
      where: { followerId: user.id },
      orderBy: { following: { username: 'asc' } },
      select: {
        following: {
          select: {
            ...PUBLIC_USER,
            _count: { select: { followers: true } },
          },
        },
      },
    })

    return successResponse(res, { following: following.map((f) => f.following) })
  } catch (err) {
    console.error('[USERS GET FOLLOWING]', err)
    return errorResponse(res, 'Could not fetch following', 500)
  }
})

// ─── GET /api/users/:username ─────────────────────────────────────────────────
router.get('/:username', optionalAuthenticate, async (req, res) => {
  try {
    const { username } = req.params

    const user = await prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        avatar: true,
        bio: true,
        createdAt: true,
        _count: {
          select: {
            posts: true,
            followers: true,
            following: true,
          },
        },
        posts: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            imageUrl: true,
            caption: true,
            createdAt: true,
            _count: { select: { likes: true, comments: true } },
          },
        },
      },
    })

    if (!user) return errorResponse(res, 'User not found', 404)

    const viewerId = req.user?.id
    let followState = 'none'
    let followsYou = false
    let pendingRequestCount = 0

    if (viewerId === user.id) {
      pendingRequestCount = await prisma.followRequest.count({ where: { targetId: user.id } })
    } else if (viewerId) {
      const [follow, request, reverse] = await Promise.all([
        prisma.follow.findUnique({
          where: { followerId_followingId: { followerId: viewerId, followingId: user.id } },
          select: { followerId: true },
        }),
        prisma.followRequest.findUnique({
          where: { requesterId_targetId: { requesterId: viewerId, targetId: user.id } },
          select: { id: true },
        }),
        prisma.follow.findUnique({
          where: { followerId_followingId: { followerId: user.id, followingId: viewerId } },
          select: { followerId: true },
        }),
      ])
      followState = follow ? 'following' : request ? 'requested' : 'none'
      followsYou = Boolean(reverse)
    }

    return successResponse(res, {
      user: {
        ...user,
        isFollowing: followState === 'following',
        followState,
        followsYou,
        pendingRequestCount,
      },
    })
  } catch (err) {
    console.error('[USERS GET PROFILE]', err)
    return errorResponse(res, 'Could not fetch profile', 500)
  }
})

// ─── PUT /api/users/me ────────────────────────────────────────────────────────
router.put('/me', authenticate, upload.single('avatar'), async (req, res) => {
  try {
    const { bio, removeAvatar } = req.body
    let avatarUrl
    let avatarData = {}

    if (req.file) {
      avatarUrl = await uploadImage(req.file.buffer, 'pixora/avatars')
      avatarData = { avatar: avatarUrl }
    } else if (removeAvatar === 'true') {
      avatarData = { avatar: null }
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        ...(bio !== undefined && { bio }),
        ...avatarData,
      },
      select: {
        id: true, username: true, email: true,
        avatar: true, bio: true, createdAt: true,
      },
    })

    return successResponse(res, { user: updated }, 'Profile updated')
  } catch (err) {
    console.error('[USERS UPDATE ME]', err)
    return errorResponse(res, 'Could not update profile', 500)
  }
})

// ─── POST /api/users/:id/follow ───────────────────────────────────────────────
// Toggles between: follow / unfollow, and sends or cancels a follow request.
router.post('/:id/follow', authenticate, async (req, res) => {
  try {
    const targetId = req.params.id
    const requesterId = req.user.id

    if (requesterId === targetId) {
      return errorResponse(res, 'You cannot follow yourself', 400)
    }

    const target = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, username: true, avatar: true },
    })
    if (!target) return errorResponse(res, 'User not found', 404)

    const io = req.app.get('io')
    const key = { followerId: requesterId, followingId: targetId }

    const existingFollow = await prisma.follow.findUnique({
      where: { followerId_followingId: key },
      select: { followerId: true },
    })

    if (existingFollow) {
      await prisma.follow.delete({ where: { followerId_followingId: key } })
      return successResponse(res, { following: false, requested: false }, 'Unfollowed')
    }

    const existingRequest = await prisma.followRequest.findUnique({
      where: { requesterId_targetId: { requesterId, targetId } },
      select: { id: true },
    })

    if (existingRequest) {
      await prisma.followRequest.delete({ where: { id: existingRequest.id } })
      return successResponse(res, { following: false, requested: false }, 'Follow request cancelled')
    }

    // They already follow you: follow back straight away instead of queueing a request.
    const reverse = await prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: targetId, followingId: requesterId } },
      select: { followerId: true },
    })

    if (reverse) {
      await prisma.follow.create({ data: { followerId: requesterId, followingId: targetId } })
      io?.to(targetId).emit('follow:new', {
        from: { id: requesterId, username: req.user.username, avatar: req.user.avatar },
      })
      return successResponse(res, { following: true, requested: false }, 'Followed')
    }

    const request = await prisma.followRequest.create({
      data: { requesterId, targetId },
      select: requesterSelect,
    })

    io?.to(targetId).emit('follow:request:new', { request })

    return successResponse(
      res,
      { following: false, requested: true, request },
      'Follow request sent',
      201
    )
  } catch (err) {
    console.error('[USERS FOLLOW]', err)
    return errorResponse(res, 'Follow action failed', 500)
  }
})

export default router
