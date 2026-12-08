// 内置浏览器 cookie 导入读取钥匙串里来源浏览器的 Safe Storage 口令（macOS）。编译为 Node-API 模块，由 Electron main 进程加载：
// 钥匙串授权框里的请求方因此是 Coko 自身，用户选“始终允许”时加入访问列表的也只是 Coko，而不是任何程序都能调用的
// /usr/bin/security。查找在 libuv 线程池中进行，授权框等待用户时不阻塞 main 进程。
//
// 导出 findGenericPassword(service, account): Promise<string | number>：成功时为口令，失败时为 OSStatus
// （-128 用户拒绝，-25300 没有该条目）。不依赖 node_api.h：只声明用到的 Node-API C 函数（ABI 稳定），链接时由宿主进程提供。
#include <Security/Security.h>
#include <stdlib.h>
#include <string.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_deferred__ *napi_deferred;
typedef struct napi_async_work__ *napi_async_work;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
typedef void (*napi_async_execute_callback)(napi_env, void *);
typedef void (*napi_async_complete_callback)(napi_env, napi_status, void *);

extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern napi_status napi_get_value_string_utf8(napi_env, napi_value, char *, size_t, size_t *);
extern napi_status napi_create_string_utf8(napi_env, const char *, size_t, napi_value *);
extern napi_status napi_create_int32(napi_env, int32_t, napi_value *);
extern napi_status napi_create_promise(napi_env, napi_deferred *, napi_value *);
extern napi_status napi_resolve_deferred(napi_env, napi_deferred, napi_value);
extern napi_status napi_reject_deferred(napi_env, napi_deferred, napi_value);
extern napi_status napi_create_async_work(napi_env, napi_value, napi_value, napi_async_execute_callback, napi_async_complete_callback, void *, napi_async_work *);
extern napi_status napi_queue_async_work(napi_env, napi_async_work);
extern napi_status napi_delete_async_work(napi_env, napi_async_work);
extern napi_status napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
extern napi_status napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern napi_status napi_throw_type_error(napi_env, const char *, const char *);

typedef struct {
  char service[256];
  char account[256];
  OSStatus status;
  char *password;
  napi_deferred deferred;
  napi_async_work work;
} Request;

static void execute(napi_env env, void *data) {
  (void)env;
  Request *request = data;
  UInt32 length = 0;
  void *bytes = NULL;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  // 02 号证据实测的接口：拒绝返回 errSecUserCanceled（-128）。
  request->status = SecKeychainFindGenericPassword(NULL, (UInt32)strlen(request->service), request->service, (UInt32)strlen(request->account),
                                                   request->account, &length, &bytes, NULL);
  if (request->status == errSecSuccess) {
    request->password = malloc(length + 1);
    memcpy(request->password, bytes, length);
    request->password[length] = '\0';
    SecKeychainItemFreeContent(NULL, bytes);
  }
#pragma clang diagnostic pop
}

static void complete(napi_env env, napi_status status, void *data) {
  (void)status;
  Request *request = data;
  napi_value result;
  if (request->password != NULL) {
    napi_create_string_utf8(env, request->password, strlen(request->password), &result);
    memset(request->password, 0, strlen(request->password));
    free(request->password);
  } else {
    napi_create_int32(env, request->status, &result);
  }
  napi_resolve_deferred(env, request->deferred, result);
  napi_delete_async_work(env, request->work);
  free(request);
}

static napi_value find_generic_password(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  Request *request = calloc(1, sizeof(Request));
  size_t written;
  if (argc < 2 || napi_get_value_string_utf8(env, argv[0], request->service, sizeof request->service, &written) != 0 ||
      napi_get_value_string_utf8(env, argv[1], request->account, sizeof request->account, &written) != 0) {
    free(request);
    napi_throw_type_error(env, NULL, "findGenericPassword(service, account) expects two strings");
    return NULL;
  }
  napi_value promise, name;
  napi_create_promise(env, &request->deferred, &promise);
  napi_create_string_utf8(env, "coko-keychain", 13, &name);
  napi_create_async_work(env, NULL, name, execute, complete, request, &request->work);
  napi_queue_async_work(env, request->work);
  return promise;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "findGenericPassword", 19, find_generic_password, NULL, &fn);
  napi_set_named_property(env, exports, "findGenericPassword", fn);
  return exports;
}
