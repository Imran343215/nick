import mongoose, { Schema, model, models } from "mongoose";

/** An Expo push token for one phone running the admin app. */
export interface IAdminPushToken {
  token: string;
  platform?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const AdminPushTokenSchema = new Schema<IAdminPushToken>(
  {
    token: { type: String, required: true, unique: true, trim: true },
    platform: { type: String, trim: true },
  },
  { timestamps: true }
);

const AdminPushToken =
  (models.AdminPushToken as mongoose.Model<IAdminPushToken>) ||
  model<IAdminPushToken>("AdminPushToken", AdminPushTokenSchema);

export default AdminPushToken;
