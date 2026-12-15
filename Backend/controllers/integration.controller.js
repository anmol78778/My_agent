import jwt from 'jsonwebtoken'
import { googleOAuthClient, scopes } from '../config/googleOAuth.js'
import Integration from '../models/integration.model.js'
import { encrypt } from '../config/encrypt-decrypt.js'

export const connectGoogle = async (req, res) => {
    try {
        const userId = req.user._id

        const state = jwt.sign({
            userId:String(userId),
            purpose: "google-oauth"
        },
            process.env.JWT_SECRET,
            { expiresIn: "10m" }
        )

        const url = googleOAuthClient.generateAuthUrl({
            access_type: 'offline',
            scope: scopes,
            state,
            prompt:"concent"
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
            return res.status(400).json({ message: 'google auth failed' })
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


const INSTAGRAM_SCOPES=[
    "instagram_basic",
    "instagram_content_publish"
];

export const connectInsta = async (req, res) => {
    try {
        const userId = req.user._id

        const state = jwt.sign({
            userId:String(userId),
            purpose: "instagram-oauth"
        },
            process.env.JWT_SECRET,
            { expiresIn: "10m" }
        )

        const params=new URLSearchParams({
            client_id:process.env.INSTAGRAM_APP_ID,
            config_id:process.env.INSTAGRAM_CONFIG_ID,
            display:"popup",
            override_default_response_type:"true",
            redirect_uri:process.env.INSTAGRAM_REDIRECT_URI,
            response_type:"code",
            state,
            prompt:"login"
        })

        const url=`https://www.facebook.com/dialog/oauth?${params.toString()}`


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


