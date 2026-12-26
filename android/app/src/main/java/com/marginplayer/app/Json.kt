package com.marginplayer.app

import org.json.JSONArray
import org.json.JSONObject

/** Turns a value into JavaScript source (JSON), to pass it to a page. */
object Json {
    fun of(value: Any?): String = when (value) {
        null -> "null"
        is String -> JSONObject.quote(value)
        is Boolean -> value.toString()
        is Double -> if (value.isFinite()) value.toString() else "0"
        is Float -> if (value.isFinite()) value.toString() else "0"
        is Number -> value.toString()
        is JSONObject -> value.toString()
        is JSONArray -> value.toString()
        is Map<*, *> -> JSONObject(value).toString()
        is Collection<*> -> JSONArray(value).toString()
        else -> JSONObject.quote(value.toString())
    }
}
