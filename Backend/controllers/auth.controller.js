import { app } from "../config/firebase.js";
import { getAuth } from "firebase-admin/auth"
import User from "../models/user.model.js";
import jwt from "jsonwebtoken"



export const login = async (req, res) => {
    try {
        console.log("STEP 1: Login API hit");

        const { token: firebaseToken } = req.body;

        if (!firebaseToken) {
            return res.status(400).json({
                message: "Firebase token not found"
            });
        }

        console.log("STEP 2: Verifying Firebase token");

        const decoded = await getAuth(app).verifyIdToken(firebaseToken);

        console.log("STEP 3: Firebase verified:", decoded.email);

        console.log("STEP 4: Finding/creating user");

        const user = await User.findOneAndUpdate(
            { firebaseUid: decoded.uid },
            {
                $set: {
                    name: decoded.name,
                    email: decoded.email,
                    profilePicture: decoded.picture
                },
                $setOnInsert: {
                    firebaseUid: decoded.uid
                }
            },
            {
                upsert: true,
                new: true,
                runValidators: true
            }
        ).exec();

        console.log("STEP 5: User saved:", user._id);

        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is missing");
        }

        const token = jwt.sign(
            { userId: user._id },
            process.env.JWT_SECRET,
            { expiresIn: "7d" }
        );

        console.log("STEP 6: JWT generated");

        res.cookie("token", token, {
            httpOnly: true,
            secure: false,
            sameSite: "lax",
            maxAge: 7 * 24 * 60 * 60 * 1000,
            path: "/"
        });

        console.log("STEP 7: Cookie attached");

        return res.status(200).json({
            success: true,
            user
        });

    } catch (error) {
        console.error("LOGIN CONTROLLER ERROR:", error);

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

export const logout = async (req, res) => {
    try {
        res.clearCookie("token", {
            httpOnly: true,
            secure: false,
            sameSite: "strict",
            maxAge: 7 * 24 * 60 * 60 * 1000
        })

        return res.status(200).json({ message: "logout successfully" })
    } catch (error) {
        return res.status(500).json({ message: `login error ${error}` })
    }
}

export const me  = async (req,res)=>{
    try{
        const user = req.user
        return res.status(200).json(user)
    }catch(error){
       return res.status(500).json({ message: `me error ${error}` })

    }
}