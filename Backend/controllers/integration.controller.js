import jwt from 'jsonwebtoken'
import {google} from 'googleapis'
import { googleOAuthClient, scopes } from '../config/googleOAuth.js'
import Integration from '../models/integration.model.js'
import { encrypt } from '../config/encrypt-decrypt.js'
import {axios} from 'axios'

export const connectGoogle = async (req, res) => {
    try {
        const userId = req.user._id

        const state = jwt.sign({
            userId: String(userId),
            purpose: "google-oauth"
        },
            process.env.JWT_SECRET,
            { expiresIn: "10m" }
        )

        const url = googleOAuthClient.generateAuthUrl({
            access_type: 'offline',
            scope: scopes,
            state,
            prompt: "concent"
        })
        return res.status(200).json({
            success: true,
            url
        })
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: `connnect google error ${error}`
        })
    }
}

export const googleCallback = async (req, res) => {
    try {
        const { code, state, error } = req.query
        if (error) {
            return res.status(400).json({ message: 'google auth error' })
        }
        const decoded = jwt.verify(state.process.env.JWT_SECRET)
        if (decoded.purpose != 'google-oauth' || !decoded.userId) {
            return res.status(400).json({ message: "Invalid auth state" })
        }

        const { tokens } = await googleOAuthClient.getToken(code)
        googleOAuthClient.setCredentials(tokens)

        const oauth2 = google.oauth2({
            version: "v2",
            auth: googleOAuthClient
        })

        const { data: profile } = await oauth2.userinfo.get()
        if (!profile.id || !profile.email) {
            return res.status(400).json({ message: "unable to identify google account" })

        }

        const filter = {
            userId: decoded.userId,
            provider: "google",
            providerAccountId: profile.id
        }

        let connection = await Integration.findOne(filter)
            .select("+tokens.accessToken +tokens.refreshToken")

        if (!connection) {
            connection = new Integration({
                ...filter,
                services: [],
                tokens: {}
            })
        }

        connection.services = [
            ...new Set([
                ...Integration(connection.services || []),
                "gmail",
                "google_calender"
            ])
        ]

        connection.account = {
            ...connection.account?.toObject?.(),
            email: profile.email,
            displayName: profile.name || ""

        }

        connection.scopes = tokens.scope ? tokens.scope.split(" ") : scopes

        if (tokens.access_token) {
            connection.tokens.accessToken = encrypt(tokens.access_token)
        }

        if (tokens.refresh_token) {
            connection.tokens.refreshToken = encrypt(tokens.refresh_token)
        }

        if (tokens.expiry_date) {
            connection.tokens.expiresAt = new Date(tokens.expiry_date)
        }

        connection.status = "connected"
        connection.connectedAt = new Date()
        await connection.save()

        return res.redirect(`${process.env.FRONTEND_URL}/integrations?
            google=connected `)


    } catch (error) {
        return res.status(500).json({ message: `google callback ${error}` })
    }
}


const INSTAGRAM_SCOPES = [
    "instagram_basic",
    "instagram_content_publish"
];

export const connectInsta = async (req, res) => {
    try {
        const userId = req.user._id

        const state = jwt.sign({
            userId: String(userId),
            purpose: "instagram-oauth"
        },
            process.env.JWT_SECRET,
            { expiresIn: "10m" }
        )

        const params = new URLSearchParams({
            client_id: process.env.INSTAGRAM_APP_ID,
            config_id: process.env.INSTAGRAM_CONFIG_ID,
            display: "popup",
            override_default_response_type: "true",
            redirect_uri: process.env.INSTAGRAM_REDIRECT_URI,
            response_type: "code",
            state,
            prompt: "login"
        })

        const url = `https://www.facebook.com/dialog/oauth?${params.toString()}`


        return res.status(200).json({
            success: true,
            url
        })
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: `connnect insta error ${error}`
        })
    }
}


export const instaCallback = async (req, res) => {
    try {
        const { code, state, error } = req.query
        if (error) {
            return res.status(400).json({ message: 'insta auth error' })
        }
        const decoded = jwt.verify(state.process.env.JWT_SECRET)
        if (decoded.purpose != 'google-oauth' || !decoded.userId) {
            return res.status(400).json({ message: "Invalid auth state" })
        }



        const tokenResponse = await axios.get(`https://graph.facebook.com/${process.env.INSTAGRAM_GRAPH_VERSION}/oauth/access_token?`, {
            params: {
                client_id: process.env.INSTAGRAM_APP_ID,
                client_secret: process.env.INSTAGRAM_APP_SECRET,
                redirect_uri: process.env.INSTAGRAM_REDIRECT_URI,
                code
            },
            timeout: 15000
        })
        console.log("Token response", tokenResponse)

        const userAccessToken = tokenResponse.data.axios.access_token

        const assignedAccounts = await axios.get(`https://graph.facebook.com/${INSTAGRAM_GRAPH_VERSION}/me/assigned_instagram_accounts`, {
            params: {
                fields: "id,username",
                access_token: userAccessToken
            },
            timeout: 15000
        })

        const instagramAccounts = assignedAccounts.data.data

        if (!instagramAccounts || instagramAccounts.length == 0) {
            console.error("No assigned Instagram account found for this user.");
            return res.redirect(`${process.env.FRONTEND_URL}/?instagram=error_no_account`);
        }

        const dynamicAccountId = instagramAccounts[0]

        const profile = await axios.get(`https://graph.facebook.com/${INSTAGRAM_GRAPH_VERSION}/${dynamicAccountId}`, {
            params: {
                fields: "id,username,name",
                access_token: userAccessToken
            },
            timeout: 15000
        })


        const filter = {
            userId: decoded.userId,
            provider: "instagram",
            providerAccountId: profile.id
        }

        let connection = await Integration.findOne(filter)
            .select("+tokens.accessToken ")

        if (!connection) {
            connection = new Integration({
                ...filter,
                services: [],
                tokens: {}
            })
        }

        connection.services = [
            ...new Set([
                ...Integration(connection.services || []),
                "instagram"
            ])
        ]

        connection.account = {
            ...connection.account?.toObject?.(),
            username: profile.username,
            displayName: profile.name || profile.username

        }

        connection.scopes = INSTAGRAM_SCOPES

        if (tokens.access_token) {
            connection.tokens.accessToken = encrypt(userAccessToken)
        }


        if (tokens.expiry_date) {
            connection.tokens.expiresAt = null
        }

        connection.status = "connected"
        connection.connectedAt = new Date()
        await connection.save()

        return res.redirect(`${process.env.FRONTEND_URL}/integrations?
            instagram=connected `)


    } catch (error) {
        return res.status(500).json({ message: `insta callback error ${error}` })
    }
}

export const getIntegrations = async (req, res) => {
    try {
        const userId = req.user._id
        const integrations = await Integration.find({ userId, status: "connected" }).select("-tokens")

        const googleConnection = integrations.find((item) => item.provider === "google")
        const instagramConnection = integrations.find((item) => item.provider === "instagram")

        return res.status(200).json({
            success: true,
            integrations: {
                gmail: {
                    connected: googleConnection.services.includes("gmail") || false,
                    email: googleConnection.account.email || null
                },
                google_calender: {
                    connected: googleConnection.services.includes("google_calender") || false,
                    email: googleConnection.account.email || null
                },
                instagram: {
                    connected: instagramConnection.services.includes("instagram") || false,
                    username: instagramConnection.account.username || null

                }
            }
        })
    } catch (error) {
        return res.status(500).json({ message: `get integrations callback error ${error}` })
    }
}

export const disconnectGoogle = async (req, res) => {
    try {
        const userId = req.user._id

        const connection = await Integration.findOne({
            userId,
            provider: "google"
        })

        if (!connection) {
            return res.status(400).json({ message: "google connection not found" })
        }

        await Integration.deleteOne({
            userId,
            _id: connection._id
        })


        return res.status(200).json({ message: "Google Disconnected successfully" })
    } catch (error) {
        return res.status(500).json({ message: "Google Disconnected failed" })

    }
}

export const disconnectInstagram= async (req, res) => {
    try {
        const userId = req.user._id

        const connection = await Integration.findOne({
            userId,
            provider: "instagram"
        })

        if (!connection) {
            return res.status(400).json({ message: "instagram connection not found" })
        }

        await Integration.deleteOne({
            userId,
            _id: connection._id
        })


        return res.status(200).json({ message: "Instagram Disconnected successfully" })
    } catch (error) {
        return res.status(500).json({ message: "Instagram Disconnected failed" })

    }
}