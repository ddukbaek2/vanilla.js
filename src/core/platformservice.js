//==============================================================================
// 플랫폼 서비스. (출시처와 기기의 계정, 도전 과제, 클라우드 세이브. 러스트 판 platform/service 와 같다)
// - 게임은 PlatformService 하나로 쓰고, 출시처마다 다른 SDK 는 그 뒤에 숨긴다. 출시처를 바꿔도 게임 코드는 그대로다.
// - 엔진은 자리만 둔다. 출시처 SDK 를 부르는 하위 클래스는 게임이나 플랫폼 묶음이 지어 Engine.setPlatformService 에 넘긴다.
//   (러스트 판에는 엑스박스 PC 의 구현이 들어 있다. 웹에서는 돌지 않는 SDK 라 여기에는 없다)
// - 기다리는 일은 모두 Promise 를 돌려주고, 실패는 PlatformServiceError 로 거절한다.
// - 하지 않는 일은 다시 정의하지 않으면 된다. 기본 구현은 PlatformServiceErrorKind.notSupported 로 거절한다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { SaveStorage } from "../misc/savestorage.js";


//==============================================================================
// 플랫폼 서비스가 실패한 까닭의 갈래.
//==============================================================================
/** @enum { string } */
export const PlatformServiceErrorKind = System.Object.freeze({
	notSupported: "notSupported", // 이 플랫폼 서비스가 하지 않는 일이다.
	notAvailable: "notAvailable", // 플랫폼 서비스를 쓸 수 없다. (SDK 나 실행 환경이 없다)
	notInitialized: "notInitialized", // 아직 시작하지 않았거나 이미 끝났다.
	notConfigured: "notConfigured", // 게임 등록 정보가 없거나 틀리다.
	notSignedIn: "notSignedIn", // 로그인한 사용자가 없다. (화면 없이 로그인했는데 기본 사용자가 없는 것도 든다)
	cancelled: "cancelled", // 사용자가 닫았거나 엔진이 끝나며 그만두었다.
	failed: "failed" // 그 밖의 실패. (PlatformServiceError 의 code 로 본다)
});


//==============================================================================
// 로그인 방식.
//==============================================================================
/** @enum { string } */
export const PlatformSignInMode = System.Object.freeze({
	silent: "silent", // 화면 없이. (이미 로그인한 기본 사용자, 없으면 notSignedIn 으로 거절한다)
	allowUi: "allowUi" // 기본 사용자가 없으면 플랫폼의 로그인 화면을 띄운다.
});


//==============================================================================
// 플랫폼 서비스의 실패.
//==============================================================================
/**
 * @example <caption>갈래로 가르기</caption>
 * import { PlatformServiceError, PlatformServiceErrorKind } from "./build/vanilla.js";
 *
 * const error = new PlatformServiceError(PlatformServiceErrorKind.notSignedIn, 0, "signIn");
 * console.log(error.kind === PlatformServiceErrorKind.notSignedIn, error.message);
 */
export class PlatformServiceError extends System.Error {
	/** @type { string } */ kind; // 갈래. (PlatformServiceErrorKind 의 값)
	/** @type { number } */ code; // 플랫폼이 준 오류 번호. (없으면 0)
	/** @type { string } */ operation; // 실패한 일의 이름.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { string } kind 갈래. (PlatformServiceErrorKind 의 값)
	 * @param { number } code 플랫폼이 준 오류 번호. (없으면 0)
	 * @param { string } operation 실패한 일의 이름.
	 */
	constructor(kind, code, operation) {
		super(code === 0 ? operation + ": " + kind : operation + ": " + kind + " (0x" + (code >>> 0).toString(16).toUpperCase().padStart(8, "0") + ")");
		this.name = "PlatformServiceError";
		this.kind = kind;
		this.code = code;
		this.operation = operation;
	}
}


//==============================================================================
// 플랫폼 계정의 사용자.
//==============================================================================
/**
 * @example <caption>사용자 하나</caption>
 * import { PlatformUser } from "./build/vanilla.js";
 *
 * const user = new PlatformUser("1000", "Player", false);
 * console.log(user.displayName, user.isGuest);
 */
export class PlatformUser {
	/** @type { string } */ id; // 사용자 번호. (플랫폼 안에서 하나뿐인 글, 화면에 보이지 않는다)
	/** @type { string } */ displayName; // 화면에 보일 이름.
	/** @type { boolean } */ isGuest; // 손님 계정인지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { string } id 사용자 번호.
	 * @param { string } displayName 화면에 보일 이름.
	 * @param { boolean } isGuest 손님 계정인지.
	 */
	constructor(id, displayName, isGuest = false) {
		this.id = id;
		this.displayName = displayName;
		this.isGuest = isGuest;
	}
}


//==============================================================================
// 플랫폼 서비스 하나. (엔진에 하나만 끼운다, Engine.setPlatformService. 러스트 판의 PlatformService 트레이트 자리)
//==============================================================================
/**
 * @example <caption>출시처 SDK 를 부르는 플랫폼 서비스 짓기</caption>
 * import { PlatformService, PlatformUser } from "./build/vanilla.js";
 *
 * class PortalPlatformService extends PlatformService {
 * 	getName() {
 * 		return "portal";
 * 	}
 * 	async signIn(signInMode) {
 * 		return new PlatformUser("1000", "Player");
 * 	}
 * }
 *
 * const service = new PortalPlatformService();
 * service.signIn("silent").then((user) => {
 * 	console.log(service.getName(), user.displayName);
 * });
 * service.setAchievementProgress("1", 100).catch((error) => {
 * 	console.log(error.kind);
 * });
 */
export class PlatformService {
	//==============================================================================
	// 이름. (기록과 화면 표시용)
	//==============================================================================
	/**
	 * @virtual
	 * @returns { string } 플랫폼 서비스의 이름.
	 */
	getName() {
		return "";
	}

	//==============================================================================
	// 시작. (Engine.setPlatformService 가 한 번 부르고 기다린다. 거절하면 엔진은 이 서비스를 끼우지 않는다)
	//==============================================================================
	/**
	 * @virtual
	 * @returns { Promise<void> } 쓸 수 있게 되면 풀린다.
	 */
	async initialize() {
	}

	//==============================================================================
	// 프레임마다. (엔진이 씬을 갱신하기 앞에 부른다)
	//==============================================================================
	/** @virtual */
	update() {
	}

	//==============================================================================
	// 끝. (서비스를 뺄 때 한 번 부른다. 남은 일은 cancelled 로 거절하고 SDK 를 놓는다)
	//==============================================================================
	/** @virtual */
	shutdown() {
	}

	//==============================================================================
	// 로그인.
	//==============================================================================
	/**
	 * @virtual
	 * @param { string } signInMode 로그인 방식. (PlatformSignInMode 의 값)
	 * @returns { Promise<PlatformUser> } 로그인한 사용자.
	 */
	async signIn(signInMode) {
		throw new PlatformServiceError(PlatformServiceErrorKind.notSupported, 0, "signIn");
	}

	//==============================================================================
	// 로그인한 사용자.
	//==============================================================================
	/**
	 * @virtual
	 * @returns { PlatformUser | null } 사용자. (로그인하지 않았으면 null)
	 */
	getSignedInUser() {
		return null;
	}

	//==============================================================================
	// 로그인한 사용자가 게임 밖에서 바뀌었는지 꺼내기. (엔진이 프레임마다 update 뒤에 부르고, 참이면 페이지 이벤트 userChanged 를 알린다)
	// - 기기에서 로그아웃하거나 다른 사용자로 바뀐 것만 참이다. 게임이 부른 signIn 으로 로그인한 것은 그 약속이 알리므로 들지 않는다.
	// - 꺼내면 지운다. (바뀔 때마다 한 번만 참)
	//==============================================================================
	/**
	 * @virtual
	 * @returns { boolean } 지난 부름 뒤에 바뀌었으면 true.
	 * @example <caption>로그아웃하면 처음 화면으로 돌아가기</caption>
	 * import { Engine, EngineConfiguration, PageEvent } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * engine.addPageEventListener((pageEvent) => {
	 * 	if (pageEvent === PageEvent.userChanged && engine.getPlatformService().getSignedInUser() === null) {
	 * 		console.log("back to title");
	 * 	}
	 * });
	 */
	takeUserChanged() {
		return false;
	}

	//==============================================================================
	// 도전 과제의 진행도 정하기. (이미 그만큼 채운 도전 과제면 성공으로 끝난다)
	//==============================================================================
	/**
	 * @virtual
	 * @param { string } achievementId 도전 과제 이름. (플랫폼에 등록한 것)
	 * @param { number } progressPercent 진행도. (0 ~ 100, 100 이면 풀린다)
	 * @returns { Promise<void> } 플랫폼이 받으면 풀린다.
	 */
	async setAchievementProgress(achievementId, progressPercent) {
		throw new PlatformServiceError(PlatformServiceErrorKind.notSupported, 0, "setAchievementProgress");
	}

	//==============================================================================
	// 로그인한 사용자의 세이브 저장소. (여기에 쓴 것은 플랫폼이 보관하고, 되는 플랫폼은 클라우드와 맞춘다)
	// - 받은 저장소를 SaveGameManager.setStorage 에 그대로 준다.
	//==============================================================================
	/**
	 * @virtual
	 * @returns { Promise<SaveStorage> } 세이브 저장소. (클라우드와 맞추는 동안 기다린다)
	 */
	async requestSaveStorage() {
		throw new PlatformServiceError(PlatformServiceErrorKind.notSupported, 0, "requestSaveStorage");
	}
}
