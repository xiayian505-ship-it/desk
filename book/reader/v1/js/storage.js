"use strict";

/* 同網域的其他版本不共用這個名稱；只儲存本機檔案與閱讀紀錄。 */
const ReaderStorage = (() => {
    const database_name = "slowly-book-reader-v1";
    let database_promise;

    function open() {
        if (!database_promise) {
            database_promise = new Promise((resolve, reject) => {
                const request = indexedDB.open(database_name, 1);
                request.onupgradeneeded = () => {
                    request.result.createObjectStore("books", { keyPath: "id" });
                    request.result.createObjectStore("records", { keyPath: "id" });
                    request.result.createObjectStore("settings");
                };
                request.onsuccess = () => {
                    const database = request.result;
                    database.onversionchange = () => database.close();
                    resolve(database);
                };
                request.onerror = () => reject(request.error);
            });
        }
        return database_promise;
    }

    async function execute(store_name, mode, action) {
        const database = await open();
        return new Promise((resolve, reject) => {
            const transaction = database.transaction(store_name, mode);
            const request = action(transaction.objectStore(store_name));
            transaction.oncomplete = () => resolve(request.result);
            transaction.onerror = () => reject(transaction.error || request.error);
            transaction.onabort = () => reject(transaction.error || new Error("儲存取消"));
        });
    }

    async function identify(file) {
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    }

    return {
        identify,
        list: () => execute("books", "readonly", store => store.getAll()),
        get_book: id => execute("books", "readonly", store => store.get(id)),
        put_book: book => execute("books", "readwrite", store => store.put(book)),
        get_record: id => execute("records", "readonly", store => store.get(id)),
        put_record: record => execute("records", "readwrite", store => store.put(record)),
        remove_book: async id => {
            const database = await open();
            return new Promise((resolve, reject) => {
                const transaction = database.transaction(["books", "records"], "readwrite");
                transaction.objectStore("books").delete(id);
                transaction.objectStore("records").delete(id);
                transaction.oncomplete = resolve;
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error);
            });
        },
        get_setting: key => execute("settings", "readonly", store => store.get(key)),
        put_setting: (key, value) => execute("settings", "readwrite", store => store.put(value, key))
    };
})();
