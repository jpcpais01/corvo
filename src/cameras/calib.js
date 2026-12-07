// Cameras whose exact pose has been solved against the LiDAR city (tools/cams): where the lens is and where it looks.
// C: [x east, y north, z up] in metres on the city plane (z = height above sea level, same as the tiles).
// h: compass heading of the view, p: pitch up, r: roll (°), fov: vertical field of view (°), aspect: picture w/h.
// crop: the part of the picture that is the scene ([u0, v0, u1, v1], v down) — burnt-in captions are cut off.
// ptz cameras turn between presets: each preset is recognised from its picture (sig) and has its own pose.
// sig: 32×18 high-passed grey thumbnail of the preset (tools/cams/sig.py), base64 bytes (v·40+128).
// fit: how the pose was solved and how well it fits (px at 640 wide), so the card can say how sure we are.
import { $t } from '../i18n/index.js';
export const CALIB = {
  'yt-ilovelx': {
    ptz: true,
    C: [-164.8, -513.3, 58.9],
    aspect: 16 / 9,
    crop: [0, 0.045, 1, 0.94],
    presets: {
      castelo: { label: $t('São Jorge Castle'), sig: 'cnt9fX19fH19f35+fn59fn19fHx8fX18fH17e3x7eXR2f4GBgIB/gIB/f35+fX18fX19fX19fn5+fn5+fn59eHeAgoGBgYB/gIB/fn9+f35+fn19fX1+fn5+fXx9fXt3dYGCgX9/fn9/gH59fXx+g4mMkJCPjIuMjo+QkI6QkY11gIOAgH9/hIiIi4+PkJWdpK6zs7Cwrq+ztLW1tre3tHSAhYCEhoqQkpagpKq0vsCWS15qjJ1sbJeAdH1pgpBCc4GMhpKWmImBTXGLS1Omc1FYa2JbYWBcYlNAV2RlYGOFlZ+BepCjaqp2saskRFJlYV9uZ1ZmbWRtdVVIXVxkV6u2mZdyn8Flbbmji1JaV0VURGBIQTovPVNObmJDSpcwknVKkSOLh0BQWE1ZfYqLfKqOiMnCysyoqrvZ3a6fmapeS0aDQElmSlheaE+sZXW4vbyq37637JmYm6/Lq6SHn2BnaIBsmmdGRlxckHJqMpyOTS5QJTB7Oy8bK1GXgHGFS1iAlsOypLi/08J2ch8ckV9ml2pLHy8sHzVvbWZRXT6BW5FsoamNZ6WfmbLY39ONhpuXYWebucDqlIV+dHN7e6SbtXdHQEuOi2NUecjYy8Gbk7G6zdPc/9qh2b7AyLG7cKGbn4B8ZKmReplbk5ubcmJgbVxML0lNMBIqKidHi5d1wKCJhFtRkJ1+gDBMIBZEUkJfdXV6gpKcqrSxraGTPi6ajXSOhW9wdptxZ6e9vrSjg6aypZqNgnmLk4mDgIlO',
        h: 54.82, p: 2.61, r: -5.13, fov: 6.17, fit: $t('6 castle landmarks, 3 px') },
    },
  },
};
