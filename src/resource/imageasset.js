//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector2 } from "../base/vector2.js";
import { Asset, AssetType } from "../core/asset.js";
import { DecodedImageStore } from "../core/graphic/decodedimagestore.js";
import { isResponseSuccess } from "./responsecheck.js";


//==============================================================================
// 이미지 애셋.
// - 읽을 때 파일 바이트를 받아 그림 요소와, 주 스레드 밖에서 푼 ImageBitmap 을 함께 짓는다. (createImageBitmap)
//   그래서 처음 그릴 때 texImage2D 가 주 스레드에서 그림을 다시 풀지 않는다. (풀린 그림은 처음 올린 뒤 닫는다)
//   ImageBitmap 결과가 그림 요소를 올린 결과와 화소까지 같은 꼴만 미리 푼다. (DecodedImageStore)
// - 읽은 그림은 씬을 불러오는 동안(로딩 화면) SceneManager 가 GPU 에 올린다. (Graphic.prepareLoadedImages)
// - 바이트를 받지 못하면(file:// 주소, CORS 없는 다른 출처) 예전처럼 그림 요소에 주소를 바로 넣는다.
//   그때 getImage().src 는 그 주소이고, 바이트를 받았으면 blob: 주소다. (애셋 경로는 getAssetPath)
// - 그림이 다 풀려 쓸 수 있는지는 isImageReady 로 묻고, 풀리기를 기다릴 때는 waitForImageReady(프로미스)나 addImageReadyHandler(함수)를 쓴다.
//   (웹 HTMLImageElement.decode, 유니티 AsyncOperation.isDone 과 completed 의 자리) 기다림은 부른 때의 읽기 하나에 묶인다.
//==============================================================================
/**
 * @example <caption>그림 파일 읽고 크기 보기</caption>
 * import { ImageAsset } from "./build/vanilla.js";
 *
 * const imageAsset = new ImageAsset();
 * await imageAsset.load("examples/assets/spritesheet.png");
 * const imageSize = imageAsset.getImageSize();
 * console.log(imageSize.x, imageSize.y, imageAsset.isLoaded());
 */
export class ImageAsset extends Asset {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { HTMLImageElement } */ image = null; // 이미지 요소. (생성할 때 빈 요소를 만들고, 읽을 때마다 새 요소로 바꾼다)
	/** @private @type { number } */ #imageLoadNumber; // 읽기 차례 번호. (새로 읽거나 내리면 늘고, 기다림은 부른 때의 번호에 묶인다)
	/** @private @type { boolean } */ #isImageLoading; // 지금 차례의 읽기가 아직 끝나지 않았는지.
	/** @private @type { boolean } */ #isImageLoadReserved; // 읽기를 맡겨 두었으나 아직 시작하지 않았는지. (AssetLoader 가 넣은 차례, 처음 읽기가 같은 번호를 쓴다)
	/** @private @type { Error | null } */ #imageLoadError; // 지금 차례의 읽기가 실패한 까닭. (끝나지 않았거나 성공했으면 null)
	/** @private @type { Array<object> } */ #imageReadyWaiterList; // 풀리기를 기다리는 것. ({ imageLoadNumber, settle(image, error) })


	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.setAssetType(AssetType.image);
		this.image = new System.window.Image();
		this.#imageLoadNumber = 0;
		this.#isImageLoading = false;
		this.#isImageLoadReserved = false;
		this.#imageLoadError = null;
		this.#imageReadyWaiterList = [];
	}

	//==============================================================================
	// 비동기 애셋 로드.
	//==============================================================================
	/**
	 * @override
	 * @param { string } assetPath 그림 파일 경로. (이미 읽혔으면 아무것도 하지 않는다)
	 * @returns { Promise<void> } 그림이 다 읽히면 풀리는 프로미스. (읽지 못하면 거부된다)
	 */
	async load(assetPath) {

		// 이미 로드 된 상태라면.
		const isLoaded = this.isLoaded();
		if (isLoaded) {
			return Promise.resolve();
		}
		const imageLoadNumber = this.beginImageLoad();
		try {
			await this.loadImage(assetPath);
		}
		catch (error) {
			this.finishImageLoad(imageLoadNumber, error);
			throw error;
		}
		this.finishImageLoad(imageLoadNumber, null);
	}

	//==============================================================================
	// 경로로 그림 읽기. (load 가 읽기 차례를 연 뒤 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { string } assetPath 그림 파일 경로.
	 * @returns { Promise<void> } 그림이 다 읽히면 풀리는 프로미스. (읽지 못하면 거부된다)
	 */
	async loadImage(assetPath) {
		// 그림의 주인은 읽기 시작할 때 씬을 불러오던 Graphic 이다. (기다린 뒤에는 다른 엔진이 불러오기 시작했을 수 있어 먼저 받아 둔다)
		const owner = DecodedImageStore.getLoadingOwner();

		await super.load(assetPath);

		// 바이트를 받아 그림 요소와 미리 푼 그림을 함께 짓는다.
		let response = null;
		try {
			response = await System.fetch(assetPath);
		}
		catch (error) {
			response = null;
		}
		if (response !== null) {
			if (!isResponseSuccess(response, assetPath)) {
				throw new Error(`Load fail: ${assetPath}`);
			}
			const blob = await response.blob();
			await this.loadFromBlob(assetPath, blob, owner);
			this.setLoaded(true);
			return;
		}

		// 받지 못하면(fetch 가 던지면) 그림 요소에 주소를 바로 넣는다. (실패 알림은 그림 요소가 낸다)
		DecodedImageStore.release(this.image);
		this.image = new System.window.Image();
		this.image.src = assetPath;

		// 불러오기.
		await new Promise((resolve, reject) => {
			this.image.onload = () => {
				DecodedImageStore.register(this.image, null, owner);
				this.setLoaded(true);
				resolve();
			};
			this.image.onerror = () => {
				reject(new Error(`Load fail: ${assetPath}`));
			}
		});
	}

	//==============================================================================
	// 이미 가진 바이트로 읽기. (png, jpeg, webp 처럼 브라우저가 푸는 그림, 이미 읽혔어도 새 바이트로 바꾼다)
	// - 풀지 못하면 예외를 낸다. (load 와 같다)
	//==============================================================================
	/**
	 * @param { string } assetPath 실패 알림과 getAssetPath 에 쓸 이름.
	 * @param { ArrayBuffer | ArrayBufferView | Blob } bytes 그림 파일의 바이트. (Blob 이면 그대로 쓰고, 아니면 Blob 으로 감싼다)
	 * @returns { Promise<void> } 그림이 다 풀리면 풀리는 프로미스. (풀지 못하면 거부된다)
	 * @example <caption>받아 둔 바이트로 그림 읽기</caption>
	 * import { ImageAsset } from "./build/vanilla.js";
	 *
	 * const response = await fetch("assets/icons/icon.png");
	 * const bytes = await response.arrayBuffer();
	 * const imageAsset = new ImageAsset();
	 * await imageAsset.loadFromBytes("icon.png", bytes);
	 * const imageSize = imageAsset.getImageSize();
	 * console.log(imageAsset.getAssetPath(), imageSize.x, imageSize.y);
	 */
	async loadFromBytes(assetPath, bytes) {
		this.setLoaded(false);
		this.setAssetPath(assetPath);
		const imageLoadNumber = this.beginImageLoad();
		const owner = DecodedImageStore.getLoadingOwner();
		const blob = bytes instanceof System.Blob ? bytes : new System.Blob([bytes]);
		try {
			await this.loadFromBlob(assetPath, blob, owner);
		}
		catch (error) {
			this.finishImageLoad(imageLoadNumber, error);
			throw error;
		}
		this.setLoaded(true);
		this.finishImageLoad(imageLoadNumber, null);
	}

	//==============================================================================
	// Blob 으로 그림 요소와 미리 푼 그림 짓기. (load, loadFromBytes 가 같이 쓴다, 읽힘 표시는 부른 쪽이 한다)
	// - 그림 요소는 blob: 주소로 읽고, 같은 바이트를 createImageBitmap 으로 함께 푼다.
	// - 다 되면 그림 요소를 아직 올리지 않은 그림으로 맡긴다. (미리 풀지 않은 꼴이면 미리 푼 그림 없이)
	//==============================================================================
	/**
	 * @private
	 * @param { string } assetPath 실패 알림에 쓸 이름.
	 * @param { Blob } blob 그림 파일의 바이트.
	 * @param { object | null } owner 그림 주인. (읽기 시작할 때 DecodedImageStore.getLoadingOwner 로 받은 것)
	 * @returns { Promise<void> } 그림이 다 풀리면 풀리는 프로미스. (그림 요소가 풀지 못하면 거부된다)
	 */
	async loadFromBlob(assetPath, blob, owner) {
		DecodedImageStore.release(this.image);
		const objectUrl = System.URL.createObjectURL(blob);
		const image = new System.window.Image();
		this.image = image;
		const decodePromise = DecodedImageStore.decode(blob);
		try {
			await new Promise((resolve, reject) => {
				image.onload = () => {
					resolve();
				};
				image.onerror = () => {
					reject(new Error(`Load fail: ${assetPath}`));
				};
				image.src = objectUrl;
			});
		}
		catch (error) {
			const imageBitmap = await decodePromise;
			if (imageBitmap !== null) {
				imageBitmap.close();
			}
			throw error;
		}
		finally {
			System.URL.revokeObjectURL(objectUrl);
		}
		let imageBitmap = await decodePromise;
		// 그림 요소와 크기가 다르면(EXIF 방향 같은 것을 달리 읽었으면) 쓰지 않는다.
		if (imageBitmap !== null && (imageBitmap.width !== image.width || imageBitmap.height !== image.height)) {
			imageBitmap.close();
			imageBitmap = null;
		}
		// 읽는 동안 다른 그림으로 바뀌었으면 맡기지 않는다.
		if (this.image !== image) {
			if (imageBitmap !== null) {
				imageBitmap.close();
			}
			return;
		}
		DecodedImageStore.register(image, imageBitmap, owner);
	}

	//==============================================================================
	// 애셋 언로드. (아직 올리지 않은 미리 푼 그림이 있으면 닫는다)
	//==============================================================================
	/**
	 * @override
	 */
	unload() {
		const assetPath = this.getAssetPath();
		DecodedImageStore.release(this.image);
		super.unload();
		this.cancelImageLoad(new System.Error(`Load cancelled: ${assetPath}`));
	}

	//==============================================================================
	// 읽기 차례 열기. (load, loadFromBytes 가 읽기 앞에 부른다, 앞 차례를 기다리던 것은 실패로 끝낸다)
	// - AssetLoader 가 맡겨 둔 차례가 있으면 그 번호를 그대로 쓴다. (맡긴 뒤 기다리기 시작한 것이 이 읽기를 기다린다)
	//==============================================================================
	/**
	 * @private
	 * @returns { number } 연 차례의 번호. (끝날 때 finishImageLoad 에 넘긴다)
	 */
	beginImageLoad() {
		if (this.#isImageLoadReserved) {
			this.#isImageLoadReserved = false;
			return this.#imageLoadNumber;
		}
		const assetPath = this.getAssetPath();
		this.cancelImageLoad(new System.Error(`Load replaced: ${assetPath}`));
		this.#isImageLoading = true;
		return this.#imageLoadNumber;
	}

	//==============================================================================
	// 읽기 차례 맡겨 두기. (AssetLoader 가 그림을 넣을 때 부른다, 받기 전에 기다리기 시작해도 그 받기를 기다린다)
	//==============================================================================
	/**
	 * @private
	 */
	reserveImageLoad() {
		if (this.#isImageLoading) {
			return;
		}
		this.cancelImageLoad(new System.Error(`Load replaced: ${this.getAssetPath()}`));
		this.#isImageLoading = true;
		this.#isImageLoadReserved = true;
	}

	//==============================================================================
	// 읽기 차례 닫기. (그 차례를 기다리던 것을 다 풀린 그림이나 실패로 끝낸다, 뒤 차례가 열렸으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } imageLoadNumber beginImageLoad 가 준 번호.
	 * @param { Error | null } error 실패 까닭. (성공이면 null)
	 */
	finishImageLoad(imageLoadNumber, error) {
		if (imageLoadNumber !== this.#imageLoadNumber) {
			return;
		}
		this.#isImageLoading = false;
		this.#imageLoadError = error;
		this.settleImageReadyWaiters(error === null ? this.image : null, error);
	}

	//==============================================================================
	// 지금 차례 버리기. (차례 번호를 늘리고 기다리던 것을 실패로 끝낸다, 새로 읽기와 내리기가 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { Error } error 기다리던 것에 줄 실패 까닭.
	 */
	cancelImageLoad(error) {
		this.#imageLoadNumber += 1;
		this.#isImageLoading = false;
		this.#isImageLoadReserved = false;
		this.#imageLoadError = null;
		this.settleImageReadyWaiters(null, error);
	}

	//==============================================================================
	// 기다리던 것 모두 끝내기. (목록을 비운 뒤 차례로 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { HTMLImageElement | null } image 다 풀린 그림. (실패면 null)
	 * @param { Error | null } error 실패 까닭. (성공이면 null)
	 */
	settleImageReadyWaiters(image, error) {
		const imageReadyWaiterList = this.#imageReadyWaiterList;
		if (imageReadyWaiterList.length === 0) {
			return;
		}
		this.#imageReadyWaiterList = [];
		for (const imageReadyWaiter of imageReadyWaiterList) {
			imageReadyWaiter.settle(image, error);
		}
	}

	//==============================================================================
	// 풀리기 기다리기에 넣기. (이미 끝났으면 그 자리에서 부른다, waitForImageReady 와 addImageReadyHandler 가 같이 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @param { (image: HTMLImageElement | null, error: Error | null) => void } settle 다 풀린 그림이나 실패 까닭을 받는 함수.
	 */
	addImageReadyWaiter(settle) {
		const isImageReady = this.isImageReady();
		if (isImageReady) {
			settle(this.image, null);
			return;
		}
		if (!this.#isImageLoading) {
			const error = this.#imageLoadError ?? new System.Error(`Load not requested: ${this.getAssetPath()}`);
			settle(null, error);
			return;
		}
		this.#imageReadyWaiterList.push({ imageLoadNumber: this.#imageLoadNumber, settle: settle });
	}

	//==============================================================================
	// 그림이 다 풀려 쓸 수 있는지. (웹 HTMLImageElement.decode 가 풀린 뒤, 유니티 AsyncOperation.isDone 자리)
	// - 읽기가 끝나 그림 요소가 풀렸으면 참이다. 읽기 전, 읽는 중, 읽기에 실패했거나 내린 뒤에는 거짓이다.
	//==============================================================================
	/**
	 * @returns { boolean } 그림을 바로 쓸 수 있으면 참.
	 * @example <caption>읽는 중에는 거짓, 다 읽으면 참</caption>
	 * import { ImageAsset } from "./build/vanilla.js";
	 *
	 * const imageAsset = new ImageAsset();
	 * const loadPromise = imageAsset.load("examples/assets/spritesheet.png");
	 * console.log(imageAsset.isImageReady()); // false
	 * await loadPromise;
	 * console.log(imageAsset.isImageReady()); // true
	 */
	isImageReady() {
		const isLoaded = this.isLoaded();
		return isLoaded && !this.#isImageLoading;
	}

	//==============================================================================
	// 그림이 주 스레드 밖에서 풀렸는지. (처음 그리거나 GPU 에 올릴 때 주 스레드가 그림을 다시 풀지 않는지, 유니티 비동기 텍스처 올리기의 자리)
	// - 읽을 때 createImageBitmap 으로 미리 푼 그림이 있으면 참이다. 올린 뒤에도 참이다.
	// - 그림 요소와 화소까지 같게 미리 풀 수 없는 꼴(색 조각이 있는 알파 PNG, 16 비트 PNG, SVG 같은 것)은 다 읽어도 거짓이다. (그 그림은 로딩 화면 동안 주 스레드가 풀어 올린다)
	// - 읽기 전, 읽는 중, 읽기에 실패했거나 내린 뒤에는 거짓이다.
	//==============================================================================
	/**
	 * @returns { boolean } 미리 푼 그림이 있으면 참.
	 * @example <caption>다 읽은 그림이 미리 풀렸는지 보기</caption>
	 * import { ImageAsset } from "./build/vanilla.js";
	 *
	 * const imageAsset = new ImageAsset();
	 * await imageAsset.load("examples/assets/spritesheet.png");
	 * console.log(imageAsset.isImageReady(), imageAsset.isImageDecodedOffMainThread()); // true true
	 */
	isImageDecodedOffMainThread() {
		const isImageReady = this.isImageReady();
		return isImageReady && DecodedImageStore.isDecodedOffMainThread(this.image);
	}

	//==============================================================================
	// 그림이 다 풀리기 기다리기. (웹 HTMLImageElement.decode 처럼 프로미스를 돌려준다)
	// - 이미 풀렸으면 바로 풀리고, 지금 차례의 읽기가 실패하면 그 까닭으로 거부된다.
	// - 읽기를 맡기기 전이거나 내린 뒤면 바로 거부된다. 기다리는 동안 다시 읽거나 내리면 거부된다. (decode 가 src 를 바꾸면 거부되는 것과 같다)
	//==============================================================================
	/**
	 * @returns { Promise<HTMLImageElement> } 다 풀린 그림 요소로 풀리는 프로미스. (getImage 와 같은 것)
	 * @example <caption>읽기를 맡겨 두고 다른 곳에서 풀리기 기다리기</caption>
	 * import { ImageAsset } from "./build/vanilla.js";
	 *
	 * const imageAsset = new ImageAsset();
	 * imageAsset.load("examples/assets/spritesheet.png").catch(() => {
	 * });
	 * const image = await imageAsset.waitForImageReady();
	 * console.log(image.width, image.height, imageAsset.isImageReady());
	 */
	waitForImageReady() {
		return new System.Promise((resolve, reject) => {
			this.addImageReadyWaiter((image, error) => {
				if (image !== null) {
					resolve(image);
				}
				else {
					reject(error);
				}
			});
		});
	}

	//==============================================================================
	// 그림이 다 풀리면 부를 함수 넣기. (유니티 AsyncOperation.completed 자리, 한 번만 부른다)
	// - 이미 풀렸으면 그 자리에서 그림 요소로, 읽기 전이거나 실패했으면 그 자리에서 null 로 부른다.
	// - 읽는 중이면 그 읽기가 끝날 때 그림 요소나 null 로 부른다. 기다리는 동안 다시 읽거나 내리면 null 로 부른다.
	// - 함수가 던진 예외는 console.error 로 찍고 넘긴다.
	//==============================================================================
	/**
	 * @param { (image: HTMLImageElement | null) => void } imageReadyHandler 다 풀린 그림 요소를 받는 함수. (실패면 null)
	 * @example <caption>그림이 풀리면 크기 찍기</caption>
	 * import { ImageAsset } from "./build/vanilla.js";
	 *
	 * const imageAsset = new ImageAsset();
	 * const loadPromise = imageAsset.load("examples/assets/spritesheet.png");
	 * imageAsset.addImageReadyHandler((image) => {
	 * 	if (image !== null) {
	 * 		console.log(image.width, image.height);
	 * 	}
	 * 	else {
	 * 		console.log("failed");
	 * 	}
	 * });
	 * await loadPromise;
	 */
	addImageReadyHandler(imageReadyHandler) {
		this.addImageReadyWaiter((image) => {
			try {
				imageReadyHandler(image);
			}
			catch (error) {
				console.error(error);
			}
		});
	}

	//==============================================================================
	// 이미지 반환.
	//==============================================================================
	/**
	 * @returns { HTMLImageElement } 이미지 요소.
	 */
	getImage() {
		return this.image;
	}

	//==============================================================================
	// 이미지 크기 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 이미지 크기. (픽셀, 읽기 전이면 0, 0)
	 */
	getImageSize() {
		return Vector2.create(this.image.width, this.image.height);
	}
}