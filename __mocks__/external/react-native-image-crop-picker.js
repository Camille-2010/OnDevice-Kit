// react-native-image-crop-picker 的 jest mock（AccountProfileScreen 头像选取用）。
// 该包是 ESM 源码且依赖原生模块，不 mock 的话 App.test 加载即炸
// （"Cannot use import statement outside a module"）。
const mockAsset = {
  path: 'file://mock-cropped-image.jpg',
  width: 512,
  height: 512,
  mime: 'image/jpeg',
  size: 1024,
};

const singleImageResponse = () => Promise.resolve(mockAsset);

const ImageCropPicker = {
  openPicker: jest.fn(singleImageResponse),
  openCamera: jest.fn(singleImageResponse),
  openCropper: jest.fn(singleImageResponse),
  clean: jest.fn(() => Promise.resolve()),
  cleanSingle: jest.fn(() => Promise.resolve()),
};

export default ImageCropPicker;
export const openPicker = ImageCropPicker.openPicker;
export const openCamera = ImageCropPicker.openCamera;
export const openCropper = ImageCropPicker.openCropper;
export const clean = ImageCropPicker.clean;
export const cleanSingle = ImageCropPicker.cleanSingle;
